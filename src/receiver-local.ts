// Unit enums owned by a caller are private values, not module imports.
import {type Row,parts} from "./item-syntax";
import {memberName,typeName,variants} from "./record-fields";
import {type Declaration} from "./record-index";
import type {ReceiverGraph} from "./receiver-contract";
import {decl,ty,type Type} from "./receiver-types";
import {id} from "./receiver-inputs";
import type {Calls} from "./receiver-calls";
import {matchRows} from "./record-repetitions";
import {resolveVariant} from "./payload-pattern";
import {diverging} from "./payload-receiver";
import {groupEnd} from "./rust";

export function localUnit(g:ReceiverGraph,d:Declaration){
  const s=g.ctx.scope,name=typeName(d.row[d.start+1]),b=s.find([name]);
  if(!b||b.kind!=="enum"||b.owner!==s||d.row[d.start+2]!=="{"||d.row.join("")!==decl(b).row.join(""))
    throw SyntaxError("unresolved local enum "+name);
  const derives=d.attrs.flatMap(a=>a[0]==="derive"?parts(a.slice(2,-1)).map(p=>p.join("")):[]);
  if(!derives.includes("Copy")||!derives.includes("Clone")||
     derives.some(n=>!["Copy","Clone","Debug","PartialEq","Eq"].includes(n)||!s.prelude(n)))
    throw SyntaxError("unverified local enum derives "+name);
  const cases=variants(d.row.slice(d.start+3,-1));
  if(!cases.size||[...cases.values()].some(v=>v.fields||v.tuple)||g.roots.has(id(b)))
    throw SyntaxError("invalid local enum");
  g.roots.set(id(b),b);
  g.factories.enums.tables.set(id(b),{cases,mode:"unit"});
  return [(d.vis?"export ":"")+"enum "+name+" {",...[...cases.keys()].map(k=>"    "+memberName(k)+","),"}"];
}

export function enumChoice(c:Calls,row:Row,expected?:Type){
  const open=row.indexOf("{");
  if(open<2||groupEnd(row,open)!==row.length||open%2!==0||
     row.slice(1,open).some((x,k)=>k%2===1&&x!=="."))return;
  if(row[1]!=="self"&&!c.locals.has(row[1]))return;
  const value=c.expr(row.slice(1,open)),b=value.type.binding;
  const table=b&&c.graph.factories.enums.tables.get(id(b));
  if(!b||!table||!["unit","named"].includes(table.mode))return;
  if(value.type.borrow||!c.copy(value.type)||row.slice(1,open).includes("("))throw SyntaxError("expected a copied enum");
  const arms=matchRows(row,open,true);
  if(!arms?.length)throw SyntaxError("invalid enum match");
  const remaining=new Set(table.cases.keys()),lines:Row=[];
  let type=expected;
  for(const {pattern,expr} of arms){
    const tests:Row=[];
    for(let i=0;i<pattern.length;){
      const {variant,text,end}=resolveVariant(c,b,pattern,i),v=table.cases.get(variant);
      if(!v||!remaining.delete(variant))throw SyntaxError("duplicate enum case");
      i=end;
      if(v.fields){
        if(pattern.slice(i,i+3).join("")!=="{..}")throw SyntaxError("unsupported field pattern");
        tests.push("typeof "+value.text+' === "object" && '+JSON.stringify(variant)+" in "+value.text);
        i+=3;
      }else tests.push(table.unitValues?text+" === "+value.text:value.text+" === "+(table.mode==="unit"?text:JSON.stringify(variant)));
      if(i===pattern.length)break;
      if(pattern[i++]!=="|"||i===pattern.length)throw SyntaxError("expected enum alternatives");
    }
    const panic=diverging(c,expr);
    const rhs=panic?undefined:c.expr(expr,type);
    if(rhs){
      type??=rhs.type;
      c.match(rhs.type,type);
    }
    lines.push((remaining.size?tests.join(" || ")+" ? ":"")+(panic??rhs!.text));
  }
  if(remaining.size||!type||type.borrow||!c.copy(type))throw SyntaxError("incomplete enum match");
  return {text:lines.join(" :\n    "),type};
}

// Guards evaluate after the discriminant is known. The fallback must
// diverge, so an unknown or data-bearing ordinal cannot be accepted.
export function guardedChoice(c:Calls,row:Row,temp:string){
  if(row[0]!=="match")return;
  const open=row.indexOf("{");
  if(open<2||!row.includes("if",open))return;
  const arms=matchRows(row,open);
  if(!arms||arms.length<2||arms.at(-1)!.pattern.join("")!=="_")return;
  const fail=diverging(c,arms.at(-1)!.expr);
  if(!fail)return;
  const value=c.expr(row.slice(1,open)),b=value.type.binding;
  const table=b&&c.graph.factories.enums.tables.get(id(b));
  if(!b||value.type.borrow||table?.mode!=="ordinal")return;
  const seen=new Set<string>(),lines:Row=[];
  let type:Type|undefined;
  for(const {pattern,expr} of arms.slice(0,-1)){
    const {variant,text,end}=resolveVariant(c,b,pattern,0),v=table.cases.get(variant);
    if(!v||v.fields||v.tuple||seen.has(variant))throw SyntaxError("expected a unit case");
    let test=text+" === "+temp;
    if(pattern.length!==end){
      if(pattern[end]!=="if")throw SyntaxError("invalid ordinal guard");
      const guard=c.expr(pattern.slice(end+1),ty("bool"));
      c.match(guard.type,ty("bool"));
      test+=" && "+(guard.text.includes(" || ")?"("+guard.text+")":guard.text);
    }else seen.add(variant);
    const selected=c.expr(expr,type);
    type??=selected.type;
    c.match(selected.type,type);
    lines.push("    "+test+" ? "+selected.text+" :");
  }
  if(!type||type.borrow||!c.copy(type))throw SyntaxError("expected copied result");
  return {type,init:"let "+temp+" = "+value.text+";",text:lines.join("\n").trimStart()+"\n    "+fail};
}

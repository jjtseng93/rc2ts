// A concrete Option returned as impl IntoIterator yields zero or one
// elements. Keep the iterator boundary on both early and normal exits.
import {matchRows} from "./record-repetitions";
import {type Context,bind,scope,exit,methodStatements} from "./trait-control";
import {type Row} from "./item-syntax";
import {pathAt,recordFields,typeName} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {groupEnd,identifierToken} from "./rust";
import {indent} from "./record-code";
import {type Type,equal,ty} from "./receiver-types";
import {associatedType} from "./trait-constants";
import {inputType,parameters} from "./input-shapes";

export function symbolPattern(ctx:Context,row:Row){
  const open=row.indexOf("{");
  if(open<2||!identifierToken(row[open+1])||row[open+1]==="_")return false;
  const {path,end}=pathAt(row,open+1);
  return row[end]==="=>"&&ctx.v.ctx.scope.find(path)?.symbolValue!==undefined;
}

export function symbolChoice(ctx:Context,row:Row,name:string,lines:Row,loop:boolean){
  const {v,value,locals,aliases}=ctx,from=v.ctx.scope;
  const out=locals.has(name)?"$"+name:name;
  let result:Type|undefined,dst="";
  function choice(row:Row,level:number):string{
    const open=row.indexOf("{"),arms=open>1&&matchRows(row,open);
    if(!arms||!arms.length)throw SyntaxError("expected symbol match");
    const item=value(row.slice(1,open));
    if(!item.type.binding?.symbolType||item.type.borrow)throw SyntaxError("expected symbol value");
    const seen=new Set<string>(),cases:Row=[];
    let fallback=false;
    for(const {pattern,expr} of arms){
      if(fallback)throw SyntaxError("unreachable symbol arm");
      if(pattern.join("")==="_"){
        cases.push("default: {\n"+exit(expr,ctx,loop)+"\n}");
        fallback=true;continue;
      }
      const {path,end}=pathAt(pattern),key=from.find(path)?.symbolValue,sym=value(pattern);
      if(end!==pattern.length||key===undefined||seen.has(key)||!equal(sym.type,item.type))throw SyntaxError("invalid symbol pattern");
      seen.add(key);
      const label="case "+sym.text+": ";
      scope(ctx,()=>{
        const inner:Row=[],at=methodStatements(ctx,expr,inner,loop),rest=expr.slice(at);
        if(rest[0]==="match"){
          inner.push(choice(rest,level+1),"break;");
          cases.push(label+"{\n"+indent(inner.join("\n"))+"\n}");
          return;
        }
        const r=pathAt(rest);
        if(r.path.length!==2||r.end!==rest.length||locals.has(r.path[0])||r.path[0]===name)throw SyntaxError("invalid enum expression");
        const type=associatedType(from,[r.path[0]]),b=type.binding;
        if(!b||b.kind!=="enum"||v.variant(r.path,type).model.layout!=="unit")throw SyntaxError("expected unit result");
        const next=ty(type.name,[],b);
        if(result&&!equal(result,next))throw SyntaxError("inconsistent symbol result");
        result=next;
        dst=v.use(b,true,type.name);
        const body=out+" = "+dst+"."+typeName(r.path[1])+"; break;";
        cases.push(label+(inner.length?"{\n"+indent([...inner,body].join("\n"))+"\n}":body));
      });
    }
    if(!fallback||!result)throw SyntaxError("missing symbol result");
    // Evaluate each discriminant once, before the default can use other
    // fields of the same receiver. Keep shadowed bindings out of the TDZ.
    const key=(out===name?"$"+name:"$match")+(level||"");
    if([...aliases.values()].includes(key))throw SyntaxError("conflicting match binding");
    return "const "+key+" = "+item.text+";\n"+(level?"":"let "+out+": "+dst+";\n")+
      "switch ("+key+") {\n"+indent(cases.join("\n"))+"\n}";
  }
  lines.push(choice(row,0));
  if(!result||[...aliases.values()].includes(out))throw SyntaxError("invalid symbol result");
  bind(ctx,name,result,out);
}

export function vectorTail(ctx:Context,row:Row,element:Type){
  if(row.length===1&&ctx.vectors?.has(row[0])){
    const actual=ctx.value(row);
    if(actual.type.name!=="Vec"||!actual.type.args[0]||!equal(actual.type.args[0],element))throw SyntaxError("invalid vector element");
    return actual.text;
  }
  ctx.builtin("Some");
  const {v,value}=ctx,b=element.binding;
  const d=b?.owner.source().items.get(b.name);
  if(!b||b.kind!=="struct"||!d||d.row[d.start+2]!=="{"||row[0]!=="Some"||row[1]!=="("||
     groupEnd(row,1)!==row.length||row[2]!==element.name||row[3]!=="{"||groupEnd(row,3)!==row.length-1)
    throw SyntaxError("expected single record iterable");
  const fields=recordFields(d.row.slice(d.start+3,-1)),data=recordInitializer(row.slice(4,-2),fields.keys());
  if(data.base)throw SyntaxError("incomplete iterator record");
  const entries=data.fields.map(({key,value:r,shorthand})=>{
    const field=fields.get(key)!,t=inputType(b.owner,field.type,parameters([])),actual=value(r);
    if(!v.ctx.scope.accessible(b.owner,field.vis)||!equal(t,actual.type))throw SyntaxError("invalid iterator record field "+key);
    return shorthand&&actual.text===key?key:key+": "+actual.text;
  });
  return "[{ "+entries.join(", ")+" }]";
}

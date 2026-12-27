// A concrete Option returned as impl IntoIterator yields zero or one
// elements. Keep the iterator boundary on both early and normal exits.
import {matchRows} from "./record-repetitions";
import {type Context,bind} from "./trait-control";
import {type Row} from "./item-syntax";
import {pathAt,recordFields,typeName} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import {indent} from "./record-code";
import {type Type,equal,ty} from "./receiver-types";
import {associatedType} from "./trait-constants";
import {inputType,parameters} from "./input-shapes";

export function symbolChoice(ctx:Context,row:Row,name:string,lines:Row,loop:boolean){
  const {v,value,locals}=ctx,scope=v.ctx.scope;
  const open=row.indexOf("{"),arms=open>1&&matchRows(row,open);
  if(!arms||!arms.length)throw SyntaxError("expected symbol match");
  const item=value(row.slice(1,open));
  if(!item.type.binding?.symbolType||item.type.borrow)throw SyntaxError("expected symbol value");
  const seen=new Set<string>(),cases:Row=[];
  let result:Type|undefined,dst="",fallback=false;
  for(const {pattern,expr} of arms){
    if(fallback)throw SyntaxError("unreachable symbol arm");
    if(pattern.join("")==="_"){
      const skip=loop&&expr.slice(-3).join("")===";continue;";
      if(!skip){
        if(!ctx.iterable||expr.slice(-4).join("")!==";returnNone;")throw SyntaxError("invalid iterator exit");
        ctx.builtin("None");
      }
      const action=value(expr.slice(0,skip?-3:-4));
      if(!action.text.endsWith(")"))throw SyntaxError("expected call before exit");
      cases.push("default: {\n"+indent(action.text+";\n"+(skip?"continue;":"return [];"))+"\n}");
      fallback=true;continue;
    }
    const {path,end}=pathAt(pattern),key=scope.find(path)?.symbolValue,sym=value(pattern);
    if(end!==pattern.length||key===undefined||seen.has(key)||!equal(sym.type,item.type))throw SyntaxError("invalid symbol pattern");
    seen.add(key);
    const r=pathAt(expr);
    if(r.path.length!==2||r.end!==expr.length||locals.has(r.path[0])||r.path[0]===name)throw SyntaxError("invalid enum expression");
    const type=associatedType(scope,[r.path[0]]),b=type.binding;
    if(!b||b.kind!=="enum"||v.variant(r.path,type).model.layout!=="unit")throw SyntaxError("expected unit result");
    const next=ty(type.name,[],b);
    if(result&&!equal(result,next))throw SyntaxError("inconsistent symbol result");
    result=next;
    dst=v.use(b,true,type.name);
    cases.push("case "+sym.text+": "+name+" = "+dst+"."+typeName(r.path[1])+"; break;");
  }
  if(!fallback||!result)throw SyntaxError("missing symbol result");
  bind(ctx,name,result);
  // Read the discriminant once before dispatch. AOT then retains the
  // receiver's shape when a fallback arm accesses its other fields.
  const key="$"+name;
  if([...ctx.aliases.values()].includes(key))throw SyntaxError("conflicting match binding");
  lines.push("const "+key+" = "+item.text+";","let "+name+": "+dst+";","switch ("+key+") {\n"+indent(cases.join("\n"))+"\n}");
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

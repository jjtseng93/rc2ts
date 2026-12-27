// Option uses null as its only absent value. Do not flatten nested options
// or change the evaluation order of calls or their closures.
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {groupEnd} from "./rust";
import {equal,ty} from "./receiver-types";
import {inputType,parameters} from "./input-shapes";
import {bind,scope,type Context} from "./trait-control";
import type {Value} from "./trait-match";

export function optionBind(ctx:Context,base:Value,closure:Row):Value {
  const {v,locals,value}=ctx;
  const [payload]=base.type.args;
  if(closure[0]!=="|"||closure[2]!=="|"||!payload.binding||payload.borrow!=="shared")
    throw SyntaxError("expected closure on an optional borrow");
  const name=typeName(closure[1]),body=closure.slice(3);
  if(name==="_"||locals.has(name)||locals.has("and_then")||v.imports.has("and_then"))
    throw SyntaxError("shadowed and_then binding");
  const item=scope(ctx,()=>{
    bind(ctx,name,payload);
    if(body[0]!=="{")return value(body);
    if(groupEnd(body,0)!==body.length)throw SyntaxError("incomplete closure");
    const code:Row=[];
    let start=1;
    // A discarded Result<(), E>.ok()? exits this closure on Err.
    for(let i=1;i<body.length-1;){
      if(body[i]!==";"){
        i=["(","{","["].includes(body[i])?groupEnd(body,i):i+1;continue;
      }
      const op=body.slice(start,i);
      if(op.slice(-5).join("")!==".ok()?")throw SyntaxError("expected a discarded optional result");
      const result=value(op.slice(0,-5));
      if(result.type.name!=="Result"||result.type.binding||result.type.borrow||!equal(result.type.args[0],ty("()")))
        throw SyntaxError("expected unit result");
      code.push("if (!"+result.text+".ok) return null;");
      start=++i;
    }
    const last=value(body.slice(start,-1));
    code.push("return "+last.text+";");
    return {text:"{\n"+indent(code.join("\n"))+"\n}",type:last.type};
  });
  if(item.type.name!=="Option"||item.type.binding||item.type.borrow||item.type.args[0].name==="Option")
    throw SyntaxError("expected an optional closure result");
  v.host.add("and_then");
  return {text:"and_then("+base.text+", "+name+" => "+item.text+")",type:item.type};
}

export function optionDiscriminant(ctx:Context,row:Row,lines:Row){
  const {v,value,builtin,locals}=ctx;
  const name=typeName(row[0]),type=inputType(v.ctx.scope,[row[2]],parameters([])),b=type.binding;
  if(row[1]!==":"||row[3]!=="="||row[4]!=="match"||b?.kind!=="enum"||type.args.length||type.borrow||
     locals.has(name)||locals.has(row[2]))throw SyntaxError("expected a typed enum match");
  const model=v.graph.lookup(b).model;
  if(!model||model.layout!=="unit")throw SyntaxError("expected a unit variant");
  const body=row.slice(4),open=body.indexOf("{"),arms=matchRows(body,open);
  if(!arms?.length)throw SyntaxError("expected optional match arms");
  const input=value(body.slice(1,open)),t=input.type;
  if(t.name!=="Option"||t.binding||t.borrow||t.args[0].borrow||!t.args[0].binding?.symbolType)
    throw SyntaxError("expected an optional symbol");
  const seen=new Set<string>(),cases:Row=[],dst=v.use(b,true,row[2]);
  let fallback=false;
  for(const {pattern:p,expr} of arms){
    if(fallback)throw SyntaxError("unreachable option pattern");
    builtin("Some");
    if(p.join("")==="None|Some(_)"){
      builtin("None");
      if(expr.slice(-3).join(" ")!=="return None ;"||expr.at(-4)!==";")
        throw SyntaxError("expected an early return");
      const call=value(expr.slice(0,-4));
      if(!call.text.endsWith(")"))throw SyntaxError("expected operation before return");
      cases.push("default: {\n"+indent(call.text+";\nreturn null;")+"\n}");
      fallback=true;continue;
    }
    if(p[0]!=="Some"||p[1]!=="("||groupEnd(p,1)!==p.length)throw SyntaxError("expected a Some pattern");
    const constant=p.slice(2,-1),ref=pathAt(constant),x=value(constant);
    if(ref.end!==constant.length||v.ctx.scope.find(ref.path)?.symbolValue===undefined||
       seen.has(x.text)||!equal(t.args[0],x.type))throw SyntaxError("invalid symbol pattern");
    seen.add(x.text);
    const result=pathAt(expr),{c}=v.variant(result.path,type);
    if(result.path.length!==2||result.path[0]!==dst||result.end!==expr.length||c.args.length)
      throw SyntaxError("invalid switch result");
    cases.push("case "+x.text+": "+name+" = "+dst+"."+c.name+"; break;");
  }
  if(!fallback||!seen.size)throw SyntaxError("missing match arm");
  lines.push("let "+name+": "+dst+";","switch ("+input.text+") {\n"+indent(cases.join("\n"))+"\n}");
  bind(ctx,name,type);
}

// An exhaustive symbol match followed by Option::map. Map only after
// successful arms. In particular, ordinal zero is a value, never None.
export function mappedMatch(ctx:Context,row:Row,lines:Row,output:import("./trait-constants").AssociatedType,target:string){
  const {v,value,builtin,locals}=ctx;
  const open=row.indexOf("{");
  if(open<2)throw SyntaxError("expected match body");
  const end=groupEnd(row,open);
  const arms=matchRows(row.slice(0,end),open);
  if(!arms?.length||row.slice(end,end+3).join("")!==".map("||groupEnd(row,end+2)!==row.length)
    throw SyntaxError("expected a mapped match");
  const variant=pathAt(row,end+3),{c,model}=v.variant(variant.path,output);
  if(variant.end!==row.length-1||variant.path.length!==2||variant.path[0]!==output.binding?.name||locals.has(variant.path[0])||
    model.layout!=="tagged"||c.fields||c.args.length!==1||c.args[0].binding?.kind!=="enum")
    throw SyntaxError("expected a mapped constructor");
  const payload=c.args[0],b=payload.binding!,unit=v.graph.lookup(b).model;
  const input=value(row.slice(1,open)),t=input.type;
  if(unit?.layout!=="unit"||t.name!=="Option"||t.binding||t.borrow||t.args[0].borrow||!t.args[0].binding?.symbolType)
    throw SyntaxError("expected optional symbol and unit variant");
  builtin("None");builtin("Some");
  const seen=new Set<string>(),cases:Row=[];
  let none=false,other=false,dst="";
  for(const {pattern:p,expr} of arms){
    if(p.join("")==="None"){
      if(none||expr.join("")!=="None")throw SyntaxError("invalid none");
      none=true;cases.push("case null: return null;");continue;
    }
    if(other||p[0]!=="Some"||p[1]!=="("||groupEnd(p,1)!==p.length)throw SyntaxError("unreachable Some");
    if(p.join("")==="Some(_)"){
      if(expr.slice(-2).join("")!==";None")throw SyntaxError("expected a discarded diagnostic");
      const call=value(expr.slice(0,-2));
      if(!call.text.endsWith(")"))throw SyntaxError("expected a call");
      cases.push("default: {\n"+indent(call.text+";\nreturn null;")+"\n}");
      other=true;continue;
    }
    const constant=p.slice(2,-1),ref=pathAt(constant),x=value(constant);
    const sym=v.ctx.scope.find(ref.path)?.symbolValue;
    if(ref.end!==constant.length||sym===undefined||seen.has(sym)||!equal(t.args[0],x.type))throw SyntaxError("invalid symbol pattern");
    seen.add(sym);
    if(expr[0]!=="Some"||expr[1]!=="("||groupEnd(expr,1)!==expr.length)throw SyntaxError("invalid enum result");
    const result=pathAt(expr,2),item=v.variant(result.path,payload).c;
    if(result.end!==expr.length-1||item.args.length||result.path.length!==2||locals.has(result.path[0]))
      throw SyntaxError("expected unit constructor");
    const source=v.use(b,true,result.path[0]);
    if(dst&&dst!==source)throw SyntaxError("mixed constructor aliases");
    dst=source;
    cases.push("case "+x.text+": $mapped = "+dst+"."+item.name+"; break;");
  }
  if(!none||!other||!seen.size)throw SyntaxError("incomplete mapped switch");
  lines.push("let $mapped: "+dst+";", "switch ("+input.text+") {\n"+indent(cases.join("\n"))+"\n}",
    "return "+target+"."+c.name+"($mapped);");
}

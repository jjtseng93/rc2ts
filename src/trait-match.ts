// Exhaustive matches of a shared input enum. The borrowed payload
// keeps its original reference. Diverging arms exit the caller directly.
import {parts,type Row} from "./item-syntax";
import {pathAt,typeName} from "./record-fields";
import {indent} from "./record-code";
import {groupEnd} from "./rust";
import {equal,type Type} from "./receiver-types";
import {choices} from "./trait-variants";
import type {Values} from "./trait-values";

export type Value={text:string;type:Type};
export function borrowedMatch(v:Values,row:Row,name:string,locals:Map<string,Type>,aliases:Map<string,string>,value:(row:Row)=>Value,
  builtin:(name:string)=>void,lines:string[]){
  const base=locals.get(row[1]),b=base?.binding,scope=v.ctx.scope;
  if(row[0]!=="match"||!b||base.borrow!=="shared"||base.args.length||row[2]!=="{"||
     groupEnd(row,2)!==row.length||locals.has(name))
    throw SyntaxError("expected a borrowed match");
  const model=choices(b),types=new Map<string,Type|undefined>(),arms:string[]=[];
  for(const c of model.members.values()){
    const [arg]=c.args;
    if(c.fields||c.args.length>1||arg&&(!arg.binding||arg.args.length))
      throw SyntaxError("unsupported input payload "+c.name);
    types.set(c.name,arg);
  }
  const remaining=new Set(types.keys());
  let result:Type|undefined;
  for(const arm of parts(row.slice(3,-1),true)){
    const {path,end}=pathAt(arm),ref=scope.variant(path);
    if(!ref||ref.owner!==b.owner||ref.name!==b.name||!remaining.delete(ref.variant)||
       path.length!==2||locals.has(path[0]))throw SyntaxError("invalid match pattern "+path.join("::"));
    const body:string[]=[],payload=types.get(ref.variant);
    let index=end,local="";
    if(payload){
      if(arm[index]!=="("||arm[index+2]!==")")throw SyntaxError("expected a binding");
      local=typeName(arm[index+1]);
      if(locals.has(local))throw SyntaxError("shadowed match binding");
      // A let initializer precedes the new binding in Rust. Avoid
      // shadowing the JS destination when the pattern reuses its name.
      if(local===name)aliases.set(local,"$"+local);
      body.push("const "+(aliases.get(local)??local)+" = "+row[1]+".v0;");
      locals.set(local,{...payload,borrow:"shared"});
      index+=3;
    }
    if(arm[index]!=="=>")throw SyntaxError("expected an unguarded arm");
    const expr=arm.slice(index+1);
    if(expr[0]==="{"){
      if(groupEnd(expr,0)!==expr.length||expr.slice(-5).join(" ")!=="; return None ; }")
        throw SyntaxError("unsupported match block");
      builtin("None");
      const call=value(expr.slice(1,-5));
      if(!call.text.endsWith(")"))throw SyntaxError("expected an operation");
      body.push(call.text+";","return null;");
    }else{
      const item=value(expr);
      if(item.type.name!=="$None"){
        if(result&&!equal(result,item.type))throw SyntaxError("inconsistent match result");
        result=item.type;
      }
      body.push(name+" = "+item.text+";","break;");
    }
    if(local){locals.delete(local);aliases.delete(local);}
    arms.push("case "+JSON.stringify(ref.variant)+": {\n"+indent(body.join("\n"))+"\n}");
  }
  if(remaining.size||!result||result.name!=="Option"||result.binding||result.borrow||
     !result.args[0].binding||result.args[0].borrow)throw SyntaxError("expected exhaustive optional match");
  v.inputs.variants(b,types);
  lines.push("let "+name+": Option<"+v.use(result.args[0].binding)+">;",
    "switch ("+row[1]+".tag) {\n"+indent(arms.join("\n"))+"\n}");
  locals.set(name,result);
  return result;
}

// Exhaustive matches of a shared input enum. The borrowed payload
// keeps its original reference. Diverging arms exit the caller directly.
import {matchRows} from "./record-repetitions";
import {methodStatements,scope as within,type Context} from "./trait-control";
import {type Row} from "./item-syntax";
import {pathAt,typeName} from "./record-fields";
import {indent} from "./record-code";
import {groupEnd} from "./rust";
import {equal,type Type} from "./receiver-types";
import {choices} from "./trait-variants";

export type Value={text:string;type:Type};
// A tail match can return from each arm directly. A match in a field
// initializer instead needs a local, since other fields can follow it.
export function borrowedMatch(ctx:Context,row:Row,name:string,lines:string[],finish?:(expr:Row,body:Row)=>void){
  const {v,locals,aliases,value,builtin}=ctx;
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
  for(const {pattern:arm,expr} of matchRows(row,2)??[]){
    const {path,end}=pathAt(arm),ref=scope.variant(path);
    if(!ref||ref.owner!==b.owner||ref.name!==b.name||!remaining.delete(ref.variant)||
       path.length!==2||locals.has(path[0]))throw SyntaxError("invalid match pattern "+path.join("::"));
    const body:string[]=[],payload=types.get(ref.variant);
    let index=end,local="";
    if(payload&&finish&&arm.slice(index).join("")==="(_)"){
      index+=3;
    }else if(payload){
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
    if(arm.length!==index)throw SyntaxError("expected an unguarded arm");
    within(ctx,()=>{
      if(finish)return finish(expr,body);
      const start=methodStatements(ctx,expr,body),tail=expr.slice(start);
      if(tail.join(" ")==="return None ;"){
        builtin("None");
        body.push("return null;");
        return;
      }
      const item=value(tail);
      if(item.type.name!=="$None"){
        if(result&&!equal(result,item.type))throw SyntaxError("inconsistent match result");
        result=item.type;
      }
      body.push(name+" = "+item.text+";","break;");
    });
    if(local){locals.delete(local);aliases.delete(local);}
    arms.push("case "+JSON.stringify(ref.variant)+": {\n"+indent(body.join("\n"))+"\n}");
  }
  if(finish&&!remaining.size){
    v.inputs.variants(b,types);
    lines.push("switch ("+row[1]+".tag) {\n"+indent(arms.join("\n"))+"\n}");
    return base;
  }
  if(remaining.size||!result||result.name!=="Option"||result.binding||result.borrow||
     !result.args[0].binding||result.args[0].borrow)throw SyntaxError("expected exhaustive optional match");
  v.inputs.variants(b,types);
  lines.push("let "+name+": "+v.option()+"<"+v.use(result.args[0].binding)+">;",
    "switch ("+row[1]+".tag) {\n"+indent(arms.join("\n"))+"\n}");
  locals.set(name,result);
  return result;
}

// Flatten a final .ok().and_then(accessor).and_then(block). No user
// expression is duplicated, and early None exits share the tail result.
import {type Row,parts} from "./item-syntax";
import type {Calls} from "./receiver-calls";
import {groupEnd} from "./rust";
import {fresh} from "./receiver-indexed";
import {id} from "./receiver-inputs";
import {ty,bind,constraints,type Type} from "./receiver-types";
import {getter} from "./receiver-optional";

export function optionalChain(c:Calls,row:Row,docs:Map<number,Row>){
  const at=row.indexOf("ok")-1;
  if(at<1||row[at-1]!==")"||row.slice(at,at+8).join("")!==".ok().and_then(|")return;
  const end=groupEnd(row,at+6),first=fresh(c,row[at+8]),key=row[at+12];
  if(row.slice(at+9,end).join("")!=="|"+first+"."+key+"())"||row.slice(end,end+4).join("")!==".and_then(|"||
     groupEnd(row,end+2)!==row.length||row[end+5]!=="|"||row[end+6]!=="{"||groupEnd(row,end+6)!==row.length-1)
    throw SyntaxError("expected chained accessor and tail closure");
  const param=fresh(c,row[end+4]),result=c.expr(row.slice(0,at));
  const method=row.lastIndexOf(".",at-1),receiver=c.access(row.slice(0,method)),b=receiver.type.binding;
  const ext=b&&c.graph.results.get(id(b)+"::"+row[method+1]);
  if(!ext||ext.access.fn.name!==key||result.type.name!=="Result"||c.plan.result.name!=="Option"||
     c.plan.result.binding||param===first||!c.graph.ctx.scope.prelude("None")||c.locals.has("None"))
     throw SyntaxError("unresolved optional result accessor");
  c.match(result.type,ext.op.result);
  const body=row.slice(end+7,-2);
  if(body.includes(first)||body.includes("?")||body.some((x,i)=>x==="return"&&body[i+1]!=="None"))
    throw SyntaxError("unsupported closure control flow");
  const lines:Row=[];
  for(const [i,values] of docs)if(i<end+7)lines.push(...values);
  c.graph.caller.compat.add("None");
  lines.push("const "+first+" = "+result.text+";","if (!"+first+".ok) return None;",
    "const "+param+" = "+first+".value."+key+"();","if ("+param+" === None) return None;");
  c.locals.set(param,{type:ext.access.output,text:param});
  const block=c.block(body,docs,end+7,true);
  const tail=[...docs].flatMap(([i,v])=>i>row.length-2?v:[]);
  const text="{\n"+lines.map(line=>"    "+line).join("\n")+"\n"+block.slice(2);
  return tail.length?text.slice(0,-1)+tail.map(line=>"    "+line).join("\n")+"\n}":text;
}

export function optionalCall(c:Calls,row:Row,expected?:Type){
  if(row[1]==="."&&row[2]==="then_some"&&row[3]==="("&&groupEnd(row,3)===row.length&&expected?.name==="Option"&&!expected.binding){
    const cond=c.expr([row[0]]),inner=expected.args[0];
    c.match(cond.type,ty("bool"));
    const value=c.expr(row.slice(4,-1),inner);
    c.match(value.type,inner);
    if(!inner.binding||inner.borrow||c.locals.has("then_some")||c.functions.has("then_some"))
      throw SyntaxError("unsupported conditional payload");
    c.graph.caller.compat.add("then_some");
    return {type:expected,text:"then_some("+cond.text+", "+value.text+")"};
  }
  if(row.slice(-4).join("")!==".unwrap()"||row.at(-5)!==")")return;
  if(row[1]==="::"&&row[3]==="("&&groupEnd(row,3)===row.length-4){
    const b=c.graph.ctx.scope.find([row[0]]);
    const param=b&&c.graph.checkedConstructors.get(id(b)+"::"+row[2]);
    if(b&&param){
      fresh(c,"unwrap");
      const value=c.expr(row.slice(4,-5),param),type=ty(row[0],[],b);
      c.match(value.type,param);
      c.graph.caller.compat.add("unwrap");
      const name=c.graph.text(c.graph.caller,type);
      return {type,text:"unwrap("+name+"."+row[2]+"("+value.text+"))"};
    }
  }
  const open=row.lastIndexOf("(",row.length-5);
  if(open<3||row[open-2]!=="."||groupEnd(row,open)!==row.length-4)return;
  const receiver=c.access(row.slice(0,open-2)),type={...receiver.type,borrow:undefined};
  const b=type.binding,key=row[open-1],op=b&&c.graph.classes.get(b.owner)?.get(b.name)?.methods.get(key);
  if(!b||!c.copy(type)||!op?.instance||!op.context||op.type!=="Option<"+type.name+">"||op.fn.decl.vis!=="pub"||
     op.fn.generics.length!==1||op.fn.generics[0].length!==3||op.fn.params.length!==2||op.fn.params[0].type.join("")!=="u64")
     throw SyntaxError("unverified checked method "+key);
  const generic=op.fn.generics[0],vars=bind([[generic[0]]]),bounds=constraints(b.owner,[generic],vars);
  if(op.fn.params[1].type.join("")!=="&"+generic[0])throw SyntaxError("expected borrowed context");
  const args=parts(row.slice(open+1,-5),true);
  if(args.length!==2)throw SyntaxError("incorrect checked method arity");
  const call=c.call(row.slice(open+1,-5),{fn:op.fn,params:[ty("u64"),{...ty(generic[0]),borrow:"shared"}],result:type,bounds},receiver);
  if(c.locals.has("unwrapOption")||c.functions.has("unwrapOption"))throw SyntaxError("shadowed option unwrap");
  c.graph.caller.compat.add("unwrapOption");
  return {type,text:"unwrapOption("+call.text+")"};
}

export function compareWrapper(c:Calls,a:{text:string;type:Type},right:Row,op:string){
  const type={...a.type,borrow:undefined},b=type.binding;
  if(!b||!["<",">","<=",">="].includes(op)||!c.graph.classes.get(b.owner)?.has(b.name))return;
  const get=getter(c,type,true);
  if(!get)return;
  const rhs=c.expr(right,type);
  c.match(rhs.type,type);
  return {type:ty("bool"),text:a.text+get+" "+op+" "+rhs.text+get};
}

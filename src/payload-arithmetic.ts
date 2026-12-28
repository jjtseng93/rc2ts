// Widths belong to the Rust operands. Use bigint for u64 and preserve
// intermediate overflow checks even when the final result would fit.
import type {Calls} from "./receiver-calls";
import {ty,type Type} from "./receiver-types";
import {parts,type Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {stringToken} from "./record-code";
import {product as scalarProduct} from "./payload-operators";

function imported(c:Calls,name:string){
  if(c.locals.has(name)||c.functions.has(name)||c.state?.constants.has(name))
    throw SyntaxError("shadowed receiver operation "+name);
  c.graph.caller.compat.add(name);
  return name;
}

function arithmetic(c:Calls,expr:string){
  return c.state?.checked===false?"BigInt.asUintN(64, "+expr+")":imported(c,"u64")+".check("+expr+")";
}

export function wordOperation(c:Calls,row:Row,expected?:Type){
  let sum=-1,product=-1;
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(!i||["+","-","*","/","%"].includes(row[i-1]))continue;
    if(row[i]==="+"||row[i]==="-")sum=i;
    if(["*","/","%"].includes(row[i]))product=i;
  }
  const op=sum<0?product:sum;
  if(op<0)return;
  const custom=scalarProduct(c,row,op,expected);
  if(custom)return custom;
  const a=c.expr(row.slice(0,op),expected);
  c.match(a.type,ty("u64"));
  const b=c.expr(row.slice(op+1),a.type);
  c.match(b.type,a.type);
  const left=a.exact?a.text:"BigInt("+a.text+")",operator=row[op];
  const expr=left+" "+operator+" "+b.text;
  const text=operator==="/"||operator==="%"?expr:arithmetic(c,expr);
  return {type:a.type,text,exact:true};
}

export function wordMethod(c:Calls,row:Row){
  if(row[0]==="u8"&&row[1]==="::"&&row[2]==="try_from"&&row[3]==="("){
    const end=groupEnd(row,3);
    if(row.slice(end).join("")!==".unwrap()"||!c.graph.ctx.scope.prelude("TryFrom")||
       !c.graph.ctx.scope.primitive("u8"))throw SyntaxError("unsupported byte conversion");
    const value=c.expr(row.slice(4,end-1),ty("u64"));
    c.match(value.type,ty("u64"));
    return {type:ty("u8"),text:imported(c,"u8")+".try_from("+value.text+").unwrap()"};
  }
  const dot=row.findIndex((token,i)=>token==="."&&["div_ceil","saturating_sub","is_power_of_two"].includes(row[i+1])&&
    row[i+2]==="("&&groupEnd(row,i+2)===row.length);
  if(dot<1)return;
  const local=dot===1?c.locals.get(row[0])??c.state?.constants.get(row[0]):c.expr(row.slice(0,dot));
  if(!local||local.type.name!=="u64"||local.type.binding||local.type.borrow)return;
  const args=parts(row.slice(dot+3,-1),true);
  if(row[dot+1]==="is_power_of_two"){
    if(args.length)throw SyntaxError("expected no arguments");
    return {type:ty("bool"),text:imported(c,"u64")+".is_power_of_two("+local.text+")"};
  }
  if(args.length!==1)throw SyntaxError("expected one u64 method argument");
  const rhs=c.expr(args[0],local.type);
  c.match(rhs.type,local.type);
  const text=imported(c,"u64")+"."+row[dot+1]+"("+local.text+", "+rhs.text+")";
  return {type:local.type,text,exact:true};
}
export function assignLocal(c:Calls,row:Row){
  const local=c.locals.get(row[0]),compound=["+","-"].includes(row[1]);
  if(local?.mutable&&local.type.binding&&!local.type.borrow&&c.copy(local.type)&&row[1]==="="){
    const rhs=c.expr(row.slice(2),local.type);
    c.match(rhs.type,local.type);
    return local.text+" = "+rhs.text+";";
  }
  if(local?.owned&&local.mutable&&!local.moved&&row[1]==="="&&row[3]==="::"){
    const value=c.expr(row.slice(2),local.type);
    c.match(value.type,local.type);
    return local.text+" = "+value.text+";";
  }
  if(!local?.mutable||local.type.binding||!["bool","u64"].includes(local.type.name)||
     row[1+Number(compound)]!=="="||compound&&local.type.name!=="u64")
    throw SyntaxError("invalid local assignment "+row[0]);
  const rhs=c.expr(row.slice(2+Number(compound)),local.type);
  c.match(rhs.type,local.type);
  const text=compound?arithmetic(c,local.text+" "+row[1]+" "+rhs.text):rhs.text;
  return local.text+" = "+text+";";
}

export function receiverAssert(c:Calls,row:Row){
  if(row[0]!=="assert"||row[1]!=="!")return;
  if(!c.graph.ctx.scope.prelude("assert")||row[2]!=="("||groupEnd(row,2)!==row.length)
    throw SyntaxError("expected standard assert macro");
  const [test,message,...extra]=parts(row.slice(3,-1),true);
  if(!test||extra.length)throw SyntaxError("invalid assertion arguments");
  const value=c.expr(test);
  c.match(value.type,ty("bool"));
  const args=[value.text];
  if(message){
    const text=message.length===1?stringToken(message[0]):undefined;
    if(text===undefined||/[{}]/.test(text))throw SyntaxError("unsupported assertion format");
    args.push(JSON.stringify(text));
  }
  return {text:imported(c,"assert")+"("+args.join(", ")+")",type:ty("()")};
}

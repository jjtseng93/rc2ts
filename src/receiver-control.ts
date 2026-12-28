import type {Calls} from "./receiver-calls";
import {groupEnd} from "./rust";
import {ty,scalar,type Type} from "./receiver-types";
import type {Row} from "./item-syntax";
import {id} from "./receiver-inputs";
import {mutableWord} from "./receiver-state";

// Infer an unsuffixed conditional from a subsequent method argument. Look
// through places only. The call is still checked in its own position.
export function argumentType(c:Calls,row:Row,at:number,end:number){
  if(row[at+2]!=="if")return;
  const i=row.indexOf(row[at],end+1);
  if(i<4||row[i-1]!=="("||row[i-3]!=="."||![",",")"].includes(row[i+1]))return;
  let start=i-4;
  while(start>=2&&row[start-1]===".")start-=2;
  if(!c.locals.has(row[start])||row.slice(start,i-3).includes("("))return;
  const b=c.access(row.slice(start,i-3)).type.binding;
  const op=b&&c.graph.classes.get(b.owner)?.get(b.name)?.methods.get(row[i-2]);
  const param=op?.fn.params[0]?.type;
  if(op?.instance&&param?.length===1&&scalar(param[0])&&b?.owner.primitive(param[0]))return ty(param[0]);
}

export function conditional(c:Calls,row:Row,expected?:Type){
  const open=row.indexOf("{"),next=groupEnd(row,open);
  const chained=row[next+1]==="if";
  if(open<2||row[next]!=="else"||!chained&&(row[next+1]!=="{"||groupEnd(row,next+1)!==row.length))
    throw SyntaxError("expected two scalar branches");
  const predicate=c.expr(row.slice(1,open));
  c.match(predicate.type,ty("bool"));
  const yes=row.slice(open+1,next-1),no=chained?row.slice(next+1):row.slice(next+2,-1);
  // An unsuffixed literal obtains its width from the opposite branch.
  // Type inference must not change runtime order or evaluate both values.
  const lastFirst=!expected&&(yes[0]==="if"||/^\d/.test(yes[0]));
  const a=c.expr(lastFirst?no:yes,expected);
  const copy=a.member&&a.type.borrow&&c.copy({...a.type,borrow:undefined})?{...a.type,borrow:undefined}:a.type;
  const type=expected??copy;
  c.match(copy,type);
  const b=c.expr(lastFirst?yes:no,type);
  c.match(b.type,type);
  if(type.borrow||!c.copy(type))throw SyntaxError("unsupported branch result");
  const [left,right]=lastFirst?[b,a]:[a,b];
  return {type,text:"("+predicate.text+" ? "+left.text+" : "+right.text+")"};
}

export function branchBody(row:Row,at:number){
  let binding=row[at+1]==="let";
  for(let i=at+1;i<row.length;i++){
    if(row[i]==="=")binding=false;
    else if(row[i]==="{"&&!binding)return i;
    else if(["(","[","{"].includes(row[i]))i=groupEnd(row,i)-1;
  }
  return -1;
}
export function ifEnd(row:Row,at:number){
  for(;;){
    const start=branchBody(row,at);
    if(start<0)throw SyntaxError("expected condition");
    const end=groupEnd(row,start);
    if(row[end]!=="else")return end;
    if(row[end+1]==="if"){at=end+1;continue;}
    return groupEnd(row,end+1);
  }
}
export function statementEnd(row:Row,i:number){
  for(;i<row.length;i++){
    if(["{","(","["].includes(row[i]))i=groupEnd(row,i)-1;
    else if(row[i]===";")return i;
  }
  return -1;
}

export function scalarAccess(c:Calls,row:Row){
  const local=c.locals.get(row[0]==="*"?row[1]:row[0]);
  if(row.length===2&&row[0]==="*"&&local?.type.borrow==="mut"&&c.state?.scalarRecord(local.type))
    return {text:local.text+".v",type:{...local.type,borrow:undefined}};
  if(!local||!mutableWord(local.type))return;
  const t=ty(local.type.name);
  if(row.length===2&&row[0]==="*")return {text:local.text+".v",type:t};
  const saturating=t.name==="u64"&&row[2]==="saturating_sub";
  if(row[1]==="."&&(saturating||row[2]==="is_multiple_of")&&row[3]==="("&&groupEnd(row,3)===row.length){
    const rhs=c.expr(row.slice(4,-1),t);
    c.match(rhs.type,t);
    return {text:local.text+"."+row[2]+"("+rhs.text+")",type:saturating?t:ty("bool")};
  }
}
export function writeScalar(c:Calls,row:Row){
  const place=scalarAccess(c,row.slice(0,2));
  const i=row[2]==="+"||row[2]==="-"?3:2;
  if(!place||row[i]!=="=")throw SyntaxError("expected a mutable scalar");
  const value=c.expr(row.slice(i+1),place.type);
  c.match(value.type,place.type);
  if(i===3&&place.type.binding){
    const b=place.type.binding;
    if(row[2]!=="+"||!c.graph.operators.get(id(b))?.assign)throw SyntaxError("unsupported scalar assignment");
    const target=c.graph.text(c.graph.caller,place.type);
    return target+".add_assign("+c.locals.get(row[1])!.text+", "+value.text+");";
  }
  return place.text+" "+row.slice(2,i+1).join("")+" "+value.text+";";
}

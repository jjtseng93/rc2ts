// The module index has flat tokens after cfg/include expansion. The program
// reader has balanced groups from rustc_lexer. Keep each reader's original
// tokens and positions, and share the grammar for declaration headers.
import {groupEnd,identifierToken} from "./rust";

export type Row=string[];
type Groups={body(id:string):Row};

function next(row:Row,i:number){
  return ["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
}

// Split only at commas outside both generic arguments and token trees.
// In particular, a comparison in a const block is not an angle bracket.
export function parts(row:Row,expressions=false):Row[]{
  const result:Row[]=[];
  let start=0,depth=0;
  for(let i=0;i<row.length;i=next(row,i)){
    if(row[i]==="<"&&(!expressions||depth||row[i-1]==="::"))depth++;
    if(row[i]===">"&&depth)depth--;
    if(row[i]===","&&!depth){result.push(row.slice(start,i));start=i+1;}
  }
  if(start<row.length)result.push(row.slice(start));
  return result;
}
export function close(row:Row,i:number){
  if(row[i]!=="<")throw SyntaxError("expected <");
  let depth=0;
  for(;i<row.length;i=next(row,i)){
    if(row[i]==="<")depth++;
    if(row[i]===">"&&!--depth)return i;
  }
  throw SyntaxError("missing >");
}

export function parametersAt(row:Row,i:number){
  const end=row[i]==="<"?close(row,i)+1:i;
  const params=end===i?[]:parts(row.slice(i+1,end-1));
  if(params.some(p=>!p.length))throw SyntaxError("empty generic parameter");
  return {end,params};
}

export function functionHeader(row:Row,start:number,groups?:Groups){
  const name=row[start+1];
  if(row[start]!=="fn"||!identifierToken(name))return;
  const {params:generics,end}=parametersAt(row,start+2);
  const opener=row[end];
  if(!opener?.startsWith("("))return;
  let i=next(row,end);
  const params=parts(groups?groups.body(opener):row.slice(end+1,i-1));
  function until(stop?:string){
    const from=i;
    while(i<row.length&&row[i]!==";"&&!row[i].startsWith("{")&&row[i]!==stop)
      i=row[i]==="<"?close(row,i)+1:next(row,i);
    return row.slice(from,i);
  }
  const typed=row[i]==="->";
  if(typed)i++;
  const result=typed?until("where"):[];
  if(typed&&!result.length)throw SyntaxError("missing function result");
  const predicates=row[i]==="where"?(i++,parts(until())):[];
  if(row[i]!==";"&&!row[i]?.startsWith("{"))return;
  return {name,generics,params,result,predicates,body:i};
}

export function parameter(row:Row){
  const start=row[0]==="mut"?1:0;
  if(!identifierToken(row[start])||row[start+1]!==":"||row.length<start+3)return;
  return {name:row[start],mutable:!!start,type:row.slice(start+2)};
}

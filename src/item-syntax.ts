// The module index has flat tokens after cfg/include expansion. The program
// reader has balanced groups from rustc_lexer. Keep each reader's original
// tokens and positions, and share the grammar for declaration headers.
import {groupEnd,identifierName,identifierToken,tsName} from "./rust-tokens";

export type Row=string[];
type Groups={body(id:string):Row};

// Do not infer a missing 'pub' from an unhandled item. In particular the
// visibility of an item produced by a macro is part of its expansion.
export function unsupportedItem(row:Row,start:number){
  let i=start;
  function token(){
    while(row[i]?.startsWith("//"))i++;
    return row[i];
  }
  const first=token();
  if(first==="macro")return SyntaxError("尚未支援的項目巨集定義 macro");
  if(first==="unsafe"||first==="extern"){
    i++;
    const kind=first==="unsafe"&&["extern","impl","trait","fn"].includes(token())?"unsafe "+token():first;
    return SyntaxError("尚未支援的項目 "+kind);
  }
  const path:string[]=[];
  if(first==="::"){path.push("");i++;}
  while(identifierToken(token())){
    path.push(row[i++]);
    if(token()==="!"){
      i++;
      if(path.length===1&&first==="macro_rules"&&identifierToken(token()))
        return SyntaxError("尚未支援的項目巨集定義 macro_rules!");
      return SyntaxError("尚未支援的項目巨集呼叫 "+path.join("::")+"!");
    }
    if(token()!=="::")break;
    i++;
  }
  return SyntaxError("尚未支援的項目開頭 "+(first??"EOF"));
}

function next(row:Row,i:number){
  return ["(","[","{"].includes(String(row.at(i)))?groupEnd(row,i):i+1;
}

// Split only at commas outside both generic arguments and token trees.
// In particular, a comparison in a const block is not an angle bracket.
export function parts(row:Row,expressions=false):Row[]{
  if(!Array.isArray(row))throw TypeError("expected token array");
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

// Parentheses are balanced groups here. Select the rightmost operator at
// the lowest precedence. A turbofish is part of a path, not a comparison.
export function binaryRank(op:string){
  if(op==="||")return 0;
  if(op==="&&")return 1;
  if(op==="=="||op==="!="||op==="<"||op===">"||op==="<="||op===">=")return 2;
  if(op==="+"||op==="-")return 3;
  if(op==="*"||op==="/"||op==="%")return 4;
  return 5;
}
export function binaryAt(row:Row){
  let at=0,rank=5;
  for(let i=1;i<row.length;i++){
    const op=row[i];
    if(op==="<"&&row[i-1]==="::"){i=close(row,i);continue;}
    const r=binaryRank(op);
    if(r===5||r>rank)continue;
    if((op==="*"||op==="-")&&binaryRank(row[i-1])<5)continue;
    at=i;
    rank=r;
  }
  return at;
}

// An unannotated empty vector can acquire its element type from a push
// in the same scope. Inspect the operand, never emit or evaluate it here.
export function firstPush(g:Groups,init:Row,name:string,body:Row,after:number){
  const empty=init[0]==="Vec"&&init[1]==="::"&&init[2]==="new"&&init.length===4&&init[3].startsWith("(")&&!g.body(init[3]).length||
    init[0]==="vec"&&init[1]==="!"&&init.length===3&&init[2].startsWith("[")&&!g.body(init[2]).length;
  if(!empty||after<0)return;
  for(let i=after+1;i<body.length;i++){
    if(body[i]!==name)continue;
    if(body[i-1]==="let"||body[i-1]==="mut")break;
    if(body[i+1]==="."&&body[i+2]==="push"&&body[i+3]?.startsWith("(")){
      const arg=g.body(body[i+3]);
      if(arg.length===1||arg.length===2&&arg[0]==="-")return arg;
      break;
    }
  }
}

export function parametersAt(row:Row,i:number){
  const end=row[i]==="<"?close(row,i)+1:i;
  const params=end===i?[]:parts(row.slice(i+1,end-1));
  for(const p of params)if(!p.length)throw SyntaxError("empty generic parameter");
  return {end,params};
}

// First bind the names, then resolve the bounds in that scope. A bound on
// one parameter may mention a type declared later in the same list.
export function genericBindings(params:Row[]){
  const regions=new Set<string>(),types=new Set<string>();
  for(const part of params){
    const lifetime=part[0]==="'",token=part[lifetime?1:0];
    if(!identifierToken(token))throw SyntaxError("預期泛型參數名稱");
    const name=identifierName(token).normalize("NFC");
    if(lifetime){
      if(types.size||part.length!==2||regions.has(name)||name==="static"||name==="_")
        throw SyntaxError("無效的生命週期 "+name);
      regions.add(name);
    }else{
      if(types.has(name)||tsName(name)!==name||["_","Self","const"].includes(name)||
         part.length!==1&&(part[1]!==":"||part.length===2))
        throw SyntaxError("不支援的型別參數 "+name);
      types.add(name);
    }
  }
  return {regions,types};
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
    while(i<row.length&&row.at(i)!==";"&&!row.at(i)?.startsWith("{")&&row.at(i)!==stop)
      i=row.at(i)==="<"?close(row,i)+1:next(row,i);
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

// Rust function items in a block are visible throughout that block. They
// have their own parameters and cannot close over the outer function's lets.
// Only remove the declaration at the current depth, never nested groups.
export function takeLocalFunctions(g:Groups,body:Row){
  const items:Row=[];
  for(let i=body.indexOf("fn");i>=0;i=body.indexOf("fn",i)){
    const header=functionHeader(body,i,g);
    if(!header||!body.at(header.body)?.startsWith("{"))throw SyntaxError("expected local function");
    for(const token of body.splice(i,header.body-i+1))items.push(token);
  }
  return items;
}

// Skip balanced token trees while looking for a delimiter at the current level.
export function outside(row:Row,stop:string,start=0){
  for(let i=start;i<row.length;){
    if(row[i]===stop)return i;
    i=["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
  }
  return row.length;
}

export function receiver(row:Row){
  if(row.at(-1)!=="self")return;
  let i=0;
  const borrow=row[i]==="&";
  if(borrow)i++;
  if(borrow&&row[i]?.startsWith("'"))i++;
  const mutable=row[i]==="mut";
  if(mutable)i++;
  if(i===row.length-1)return {mutable,borrow};
}

export class MatchArm{
  constructor(readonly pattern:Row,readonly body:Row,readonly block:boolean){}
}
// Commas after block arms are optional. Consume only the expression of
// the current arm so a following pattern cannot be swallowed into it.
export function matchArms(g:Groups,row:Row){
  const result:MatchArm[]=[];
  for(let i=0;i<row.length;){
    const arrow=row.indexOf("=>",i);
    if(arrow<=i||arrow+1===row.length)throw SyntaxError("expected match arm");
    const pattern=row.slice(i,arrow);
    i=arrow+1;
    const block=row[i].startsWith("{");
    let body:Row;
    if(block)body=g.body(row[i++]);
    else{
      const comma=row.indexOf(",",i);
      body=row.slice(i,comma<0?undefined:comma);
      i=comma<0?row.length:comma;
    }
    if(row.at(i)===",")i++;
    result.push(new MatchArm(pattern,body,block));
  }
  if(!result.length)throw SyntaxError("expected match arms");
  return result;
}

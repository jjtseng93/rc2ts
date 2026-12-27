// If a private child only imports its parent, the reexported data types
// can occupy their original positions in the parent. Require the index
// to resolve each spelling through both paths to the very same definition.
import {sameBinding} from "./input-shapes";
import {type Row} from "./item-syntax";
import {attributes,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd,identifierName} from "./rust";
import {visibility,type ResolveUse} from "./use";

function data(row:Row,name:string,scope:RecordScope){
  const code=row.filter(t=>!t.startsWith("//"));
  if(!shape(code.slice(0,5),"use super::*;"))return false;
  const declarations=code.slice(5);
  if(declarations.some((t,i)=>t==="super"||t==="self"&&declarations[i+1]==="::"||t==="mod"))return false;
  const locals=new Set<string>();
  for(let i=5;i<code.length;){
    const v=visibility(code,attributes(code,i).end),kind=code[v.end],id=code[v.end+1];
    const end=itemEnd(code,v.end);
    if(end<=i)return false;
    if(kind==="impl"){
      if(v.scope||!locals.has(id)||code[v.end+2]!=="{")return false;
    }else{
      if(!["struct","enum"].includes(kind)||v.scope!=="crate"||locals.has(id))return false;
      const b=scope.find([name,id]);
      if(!b||b.kind!==kind||b.owner.file!==scope.file||b.owner.id!==scope.id+"::"+name||
         !sameBinding(scope.find([id]),b))return false;
      locals.add(id);
    }
    i=end;
  }
  return !!locals.size;
}
export function inlineForward(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!tokens.includes("mod")||!tokens.includes("super")||!tokens.includes("*"))return tokens;
  const out:Row=[];
  let start=0;
  for(let i=0;i<tokens.length;){
    if(["(","{","["].includes(tokens[i])){i=groupEnd(tokens,i);continue;}
    if(tokens[i++]!=="pub")continue;
    const at=i-1;
    let previous=at-1;
    while(tokens[previous]?.startsWith("//"))previous--;
    if(previous>=0&&![";","}"].includes(tokens[previous]))continue;
    const head=shape(tokens.slice(at,at+11),"pub(crate) use @child::*; mod @child");
    if(!head||tokens[at+11]!=="{")continue;
    const end=groupEnd(tokens,at+11),row=tokens.slice(at+12,end-1);
    if(tokens.filter(t=>identifierName(t)===head.child).length!==2||!data(row,head.child,resolve.recordIndex().scope))continue;
    for(let j=start;j<at;j++)out.push(tokens[j]);
    const semicolon=row.indexOf(";");
    for(let j=0;j<row.length;j++)if(j>semicolon||row[j].startsWith("//"))out.push(row[j]);
    start=i=end;
  }
  return start?out.concat(tokens.slice(start)):tokens;
}

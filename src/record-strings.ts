import type {Row} from "./item-syntax";
import {stringToken,type Expression} from "./record-code";
import {pathAt} from "./record-fields";
import type {RecordFunctions} from "./record-functions";
import {ref,sameType} from "./record-schema";
import {identifierToken} from "./rust";

// The lookup must take place when the translated program runs. Unlike
// option_env! the value is not an input to the translation.
export function environmentFallback(code:RecordFunctions,row:Row):Expression{
  const {path,end}=pathAt(row);
  if(row[end]!=="("||row.slice(end+2,end+9).join("")!==").unwrap_or_else(|_|"||
      row.slice(end+10).join("")!==".into())"||code.schema.find(code.scope,path)?.external!=="std::env::var"||
      code.locals.has(path[0])||code.locals.has("env")||code.functions.has("env"))
    throw SyntaxError("expected std::env::var with a literal fallback");
  const key=stringToken(row[end+1]),fallback=stringToken(row[end+9]);
  if(!key||/[=\0]/.test(key)||fallback===undefined)throw SyntaxError("invalid environment lookup");
  return {type:ref("String"),code:"("+code.use("env",true)+".var("+JSON.stringify(key)+") ?? "+JSON.stringify(fallback)+")"};
}

// Implicit string captures only. Escape the literal parts independently
// from captured identifiers to keep template syntax in the input inert.
export function captures(code:RecordFunctions,input:Row,macro:"format"|"write"){
  const chunks:{text?:string;value?:string}[]=[];
  const pattern=input.length===1?stringToken(input[0]):undefined;
  if(pattern===undefined||!code.scope.prelude(macro))throw SyntaxError("expected "+macro+"! literal");
  let text="";
  const flush=()=>{
    if(text)chunks.push({text});
    text="";
  };
  for(let i=0;i<pattern.length;i++){
    const c=pattern[i];
    if(c!=="{"&&c!=="}"){text+=c;continue;}
    if(pattern[i+1]===c){text+=c;i++;continue;}
    const end=pattern.indexOf("}",i+1);
    const id=pattern.slice(i+1,end),value=code.locals.get(id);
    if(c!=="{"||end===-1||!identifierToken(id)||!value||
       !sameType(value.type,ref("str"))&&!sameType(value.type,ref("String"))&&
       !(macro==="write"&&!value.type.def&&/^u(8|16|32)$/.test(value.type.name)))
      throw SyntaxError("expected string capture in format!");
    flush();
    chunks.push({value:value.code});
    i=end;
  }
  flush();
  return chunks;
}

export function capturedFormat(code:RecordFunctions,input:Row):Expression{
  const chunks=captures(code,input,"format");
  const text=chunks.map(c=>c.value===undefined?
    JSON.stringify(c.text).slice(1,-1).replaceAll("`","\\`").replaceAll("${","\\${"):"${"+c.value+"}");
  return {type:ref("String"),code:"`"+text.join("")+"`"};
}

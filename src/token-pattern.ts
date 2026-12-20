import {identifierToken} from "./rust";
import type {Row} from "./item-syntax";

// Match the entire token stream. A repeated $binding must be the same
// identifier. @bindings also accept one arbitrary token (e.g. a literal)
// which the caller is responsible for validating.
export function tokenPattern(input:Row,pattern:string){
  const bindings:Record<string,string>=Object.create(null);
  const tokens=pattern.trim().split(/\s+/);
  if(input.length!==tokens.length)return;
  for(let i=0;i<input.length;i++){
    const token=tokens[i],value=input[i];
    if(token.length>1&&(token[0]==="$"||token[0]==="@")){
      const id=token.slice(1);
      if(token[0]==="$"&&!identifierToken(value)||bindings[id]!==undefined&&bindings[id]!==value)return;
      bindings[id]=value;
    }else if(token!==value)return;
  }
  return bindings;
}

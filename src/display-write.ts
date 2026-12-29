import {inside} from "./choice-head";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";

// The runtime streams literal pieces and each string field to the same
// writer. Only positional {} and named {binding} captures are accepted.
export function displayWrite(group:Row,locals:Record<string,string>){
  const [receiver,literal,...expressions]=parts(inside(group,"("));
  need(receiver?.join("")==="f"&&literal?.length===1,"Display format literal");
  const text=stringToken(literal[0]),values:Row=[];
  need(text!==undefined,"ordinary string");
  let used=0;
  for(let i=0;i<text.length;i++){
    if(text[i]!=="{"&&text[i]!=="}")continue;
    if(text[i+1]===text[i]){i++;continue;}
    const close=text.indexOf("}",i+1);
    need(text[i]==="{"&&close>i&&values.length<3,"plain string placeholder");
    const key=text.slice(i+1,close)||expressions[used++]?.join("");
    need(key&&Object.hasOwn(locals,key),"in-scope Display argument");
    values.push(locals[key]);i=close;
  }
  need(used===expressions.length,"unused Display arguments");
  return "write(f,"+[JSON.stringify(text),...values].join(",")+")";
}

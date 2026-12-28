// A hole binds one identifier (@x), one token tree (@@x), or a sequence up
// to the next top-level delimiter (@@@x). Repeated holes test equality.
import {top} from "./fragment";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {Declaration} from "./record-index";
import {groupEnd,identifierToken,rustTokens} from "./rust";
import {need} from "./traversal-model";

export type Captures=Record<string,Row>;
const cache=new Map<string,Row>();
export function bind(t:Row,s:string,env:Captures={}):Captures|undefined{
  let p=cache.get(s);
  if(!p)cache.set(s,p=rustTokens(s));
  const result:Captures=Object.assign(Object.create(null),env);
  let pos=0;
  for(let j=0;j<p.length;j++){
    if(p[j]!=="@"){if(t[pos++]!==p[j])return;continue;}
    let n=1;
    while(p[j+1]==="@"){n++;j++;}
    const key=p[++j];
    if(n===1&&(!identifierToken(t[pos])||t[pos]==="_"))return;
    const end=n===3?(p[j+1]?top(t,p[j+1],pos):t.length):n===2&&["{","(","["].includes(t[pos])?groupEnd(t,pos):pos+1;
    if(end>t.length||end===pos)return;
    const value=t.slice(pos,end);
    if(result[key]&&result[key].join(" ")!==value.join(" "))return;
    result[key]=value;pos=end;
  }
  if(pos===t.length)return result;
}
export function read(t:Row,s:string,env:Captures={}){
  const p=bind(t,s,env);
  need(p,"expected "+s+"; got "+t.slice(0,20).join(" "));
  return p;
}
export function print(a:Captures,code:string){
  return code.replace(/@(\w+)/g,(_,k)=>{need(a[k]?.length===1,"unresolved identifier "+k);return memberName(a[k][0]);});
}
export function inside(t:Row,open="{"){
  need(t[0]===open&&groupEnd(t,0)===t.length,"expected "+open);
  return t.slice(1,-1);
}
export function braces(code:string){return "{\n"+indent(code)+"\n}";}
export function fn(items:Map<string,Declaration>,name:string,head:string,sig:string){
  const d=items.get(name);
  need(d&&!d.attrs.length,"missing function "+name);
  const a=read(d.row.slice(d.start),"fn "+typeName(name)+head+" @@block");
  return {a,body:inside(a.block),source:d.row.join(" "),emit:(code:string)=>
    (d.vis?"export ":"")+"function "+name+print(a,sig)+" "+braces(code)};
}

import {groupEnd} from "./rust";
import {item,parts} from "./fragment";
type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok{
  if(!ok)throw SyntaxError("不支援的 IR 定義 "+t.slice(0,50).join(" "));
}
export function ty(t:Tokens){
  if(!t.length)return "";
  const value=t.join("").replace(/^&'tcx/,"").replaceAll("'tcx","tcx").replaceAll("::",".").replaceAll(",",", ")
    .replaceAll("(","[").replaceAll(")","]");
  check(/^[\w., <>[\]]+$/.test(value),t);
  return value;
}
export function fields(t:Tokens){
  let start=0,depth=0;
  const fields:string[]=[];
  for(let i=0;i<=t.length;i++){
    if(i===start && t[i]==="#" && t[i+1]==="["){
      const end=groupEnd(t,i+1);
      check(t.slice(i+2,end-1).join("")==="type_visitable(ignore)",t.slice(i,end));
      start=end;
      i=end-1;
      continue;
    }
    if(t[i]==="<")depth++;
    if(t[i]===">")depth--;
    if(!depth && (t[i]==="," || i===t.length)){
      if(t[start]==="pub")start++;
      if(i>start){
        check(t[start+1]===":",t.slice(start,i));
        fields.push(t[start]+": "+ty(t.slice(start+2,i)));
      }
      start=i+1;
    }
  }
  check(!depth,t);
  return fields;
}

export function irTypes(t:Tokens,source:string[],out:string[]){
  function record(name:string){
    const def=item(t,"struct",name);
    source.push(def.tokens.join(" "));
    out.push("export interface "+name+ty(def.head.slice(3))+" {",...fields(def.body).map(f=>"    "+f+","),"}","");
  }
  function enumeration(name:string,tags:string[],names:Record<string,string[]>={}){
    const def=item(t,"enum",name),wanted=new Set(tags);
    const selected=parts(def.body).filter(v=>wanted.delete(v[0]));
    check(!wanted.size,[...wanted]);
    source.push([...def.head,"{",...selected.flatMap(v=>[...v,","]),"}"].join(" "));
    out.push("export type "+name+ty(def.head.slice(3))+" =");
    for(const v of selected){
      const payload=v[1]==="{"?fields(v.slice(2,-1)):v[1]==="("?tupleFields(v.slice(2,-1),names[v[0]]??["data"]):[];
      out.push("    | { "+['tag: "'+v[0]+'"',...payload].join(", ")+" }");
    }
    out[out.length-1]+=";";
    out.push("");
  }
  return {record,enumeration};
}

function tupleFields(t:Tokens,names:string[]){
  const out:string[]=[];
  let depth=0;
  for(let i=0,start=0;i<=t.length;i++){
    if(["(","[","{"].includes(t[i])){i=groupEnd(t,i)-1;continue;}
    if(t[i]==="<")depth++;
    if(t[i]===">")depth--;
    if(!depth && (i===t.length || t[i]===",")){
      if(i>start)out.push(names[out.length]+": "+ty(t.slice(start,i)));
      start=i+1;
    }
  }
  check(!depth && out.length===names.length,t);
  return out;
}

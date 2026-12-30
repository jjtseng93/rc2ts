// SmallVec's argument is the *array*, not its element. Only select the
// array-backed host sequence if this package enables its blanket Array impl.
import {groupEnd,identifierToken} from "./rust-tokens";
import type {RecordScope} from "./record-index";
import type {Term} from "./body-values";
import type {Row} from "./item-syntax";

export function arrayBacking(owner:RecordScope,t:Row){
  const b=owner.find(["Array"]);
  if(!b||b.kind!=="trait"||b.owner!==owner)return false;
  let traits=0,impls=0;
  for(let i=0;i<t.length;){
    if(["{","[","("].includes(t[i])){i=groupEnd(t,i);continue;}
    if(t[i]==="pub"&&t[i+1]==="unsafe"&&t[i+2]==="trait"&&t[i+3]==="Array"&&t[i+4]==="{"){
      const end=groupEnd(t,i+4);
      if(t.slice(i+5,end-1).join(" ")==="type Item ; fn size ( ) -> usize ;")traits++;
      i=end;continue;
    }
    if(t[i]==="unsafe"&&t[i+1]==="impl"&&t[i+2]==="<"&&t[i+10]==="Array"&&t[i+17]==="{"){
      const type=t[i+3],count=t[i+6],end=groupEnd(t,i+17);
      const head=t.slice(i+3,i+17).join(" ");
      const body=t.slice(i+18,end-1).join(" ").replace("# [ inline ] fn ","fn ");
      if(type!==count&&identifierToken(type)&&identifierToken(count)&&
        head===type+" , const "+count+" : usize > Array for [ "+type+" ; "+count+" ]"&&
        body==="type Item = "+type+" ; fn size ( ) -> usize { "+count+" }")impls++;
      i=end;continue;
    }
    i++;
  }
  return traits===1&&impls===1;
}

export function storageType(t:Term,spelling:(t:Term)=>string){
  return "["+spelling(t.args[0])+", "+t.length+"]";
}

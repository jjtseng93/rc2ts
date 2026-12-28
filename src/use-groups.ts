// Compare resolved source paths independently of use ordering or grouping.
// Callers still check the defining modules through the record index.
import {readDirective,type Directives} from "./use";
import {rustTokens} from "./rust";
import type {Row} from "./item-syntax";

function bindings(tokens:Row){
  const d:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,d);
  if(i!==tokens.length||d.modules.length||d.uses.some(u=>u.extern||u.vis))return;
  return d.uses.map(u=>u.path.join("::")+" as "+(u.glob?"*":u.local)).sort();
}

export function sameImports(tokens:Row,pattern:string){
  const expected=bindings(rustTokens(pattern)),actual=bindings(tokens);
  return !!actual&&!!expected&&expected.length===actual.length&&expected.every((v,i)=>v===actual[i]);
}

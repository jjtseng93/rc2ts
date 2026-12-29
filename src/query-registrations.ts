import {bind,inside} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {identifierToken} from "./rust";
import {need} from "./traversal-model";

// The struct update preserves every unrelated query slot. Only shorthand
// field initializers denote the functions of the same name in this scope.
export function registrations(tokens:Row){
  const b=bind(tokens,"pub(crate) fn @provide(@p:&mut Providers){*@p=Providers @@fields;}");
  if(!b)return;
  const update=bind(inside(b.fields),"@@@names ..*@p",{p:b.p});
  if(!update)return;
  const list=update.names,fields:string[]=[];
  for(let i=0;i<list.length;i+=2){
    need(identifierToken(list[i])&&list[i+1]===",","query field");
    fields.push(list[i]);
  }
  const fn=b.provide[0],p=b.p[0];
  distinct([fn,p,...fields,"Object"]);
  return {fn,p,fields,emit:(lifetime:string)=>
    `export function ${fn}<${lifetime}>(${p}:Providers<${lifetime}>){
    Object.assign(${p},{
        ${fields.join(",\n        ")},
    })
}`};
}

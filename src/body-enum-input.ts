// An imported variant must be one of the configured Rust cases. For a
// macro declaration, compare the cases with the expansion in its defining
// scope as well as the nominal binding used by the caller.
import {derivesInput} from "./body-derive-input";
import {metadataAttribute} from "./item-attributes";
import {sameBinding} from "./input-shapes";
import {recordDeclarations,type Declaration} from "./record-index";
import type {Term} from "./body-values";

const source=new WeakMap<string[],Map<string,Declaration>>();
function same(a:string[],b:string[]){
  return a===b||a.length===b.length&&a.every((s,i)=>s===b[i]);
}
export function derivedEnumInput(t:Term,trait:"PartialEq"|"Debug"){
  const {binding:b,def:d}=t;
  if(!b?.owner.local||b.kind!=="enum"||d?.kind!=="enum"||d.name!==b.name||
    t.args.length||d.params.length||d.predicates.length||!d.cases.length||
    !sameBinding(b.owner.find([b.name]),b)||!derivesInput(b.owner,d,trait)||
    !d.attrs.every(a=>a[0]==="derive"||metadataAttribute(a)))return;
  let original:Declaration|undefined;
  if(b.expanded){
    const tokens=b.owner.expansion?.(b.name);
    if(!tokens||!b.expandedDeclaration||!same(b.expandedDeclaration.row,d.row)||
       !same(b.expanded,d.row.slice(d.start+3,-1)))return;
    let items=source.get(tokens);
    if(!items)source.set(tokens,items=recordDeclarations(tokens).items);
    original=items.get(b.name);
  }else original=b.owner.source().items.get(b.name);
  if(original&&same(original.row,d.row))return d;
}

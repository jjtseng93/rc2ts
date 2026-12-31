// An imported variant must be one of the configured Rust cases. For a
// macro declaration, compare the cases with the expansion in its defining
// scope as well as the nominal binding used by the caller.
import {derivesInput} from "./body-derive-input";
import {metadataAttribute} from "./item-attributes";
import {sameBinding} from "./input-shapes";
import {recordDeclarations,type Declaration} from "./record-index";
import {ident,type BodyValues,type Term} from "./body-values";
import type {Expr,Path} from "./body-syntax";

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

// The existing macro-enum provider uses consecutive integers for unit
// cases and one object for its final Cow payload. Verify the same order,
// including the constructor, before choosing this representation.
export type NumericCases={name:string;tag:number;payload:string};
export function numericCases(t:Term,layout:{members:ReadonlySet<string>;constructor?:string}){
  const d=derivedEnumInput(t,"PartialEq");
  if(!d||!t.binding?.expanded||!t.binding.partialEq||!layout.constructor||t.qualifiedName)return;
  const members=[...layout.members],last=d.cases.at(-1)!;
  if(last.name!==layout.constructor||last.form!=="tuple"||last.fields.length!==1||
    d.cases.length!==members.length+1||d.cases.some(c=>c.discriminant)||
    !members.every((m,i)=>d.cases[i].name===m&&d.cases[i].form==="unit"))return;
  return {name:ident(t.name),tag:members.length,payload:last.name};
}

// With derived PartialEq a unit value has no fields to compare. Preserve
// evaluation of the other operand exactly once. In ordinary record inputs
// the tag is a string. A numeric macro input uses its actual imported value.
export function compareUnit(space:BodyValues,t:Term,text:string,rhs:Expr,op:string,shadowed:(path:Path)=>boolean){
  while(rhs.kind==="group")rhs=rhs.inner;
  const reference=rhs.kind==="unary"&&rhs.op==="&"?rhs:undefined;
  let path=reference?.value??rhs;
  while(path.kind==="group")path=path.inner;
  if(path.kind!=="path"||!t.binding||t.def?.kind!=="enum"||t.pointee||
    t.borrow!==(reference?"shared":undefined)||t.def.cases.every(c=>c.form==="unit"))return;
  const p=path.path;
  if(p.qualifier||p.args.some(a=>a.length)||shadowed(p)||!derivedEnumInput(t,"PartialEq"))return;
  const variant=space.ctx.scope.variant(p.segments);
  if(!variant||variant.owner!==t.binding.owner||variant.name!==t.binding.name)return;
  const member=space.inputVariant(t,p.segments);
  if(member?.form!=="unit")return;
  const mixed=space.numericCases?.(t),eq=op==="=="?" === ":" !== ";
  if(mixed)return text+eq+mixed.name+"."+member.name;
  const record=space.recordCases?.(t);
  if(record?.ordered)return text+".tag"+eq+record.local+"."+member.name+".tag";
  if(t.binding.expanded||space.ctx.load(t.binding.owner)!==undefined||
    t.def.cases.some(c=>c.attrs.some(a=>!metadataAttribute(a,"member"))))return;
  return text+".tag"+eq+JSON.stringify(member.name);
}

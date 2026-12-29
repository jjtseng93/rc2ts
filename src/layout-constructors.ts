// Checked LayoutData record expressions. Preserve field order and project
// only the constructors consumed by this impl. Each method is selected by
// its signature and expressions and can be renamed or reordered.
import {sections,distinct} from "./expansion-bridge";
import {bind,inside,print,read,type Captures} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {itemEnd} from "./rust";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {layoutComponents} from "./layout-components";

const slots=["variants","fields","backend_repr","largest_niche","uninhabited","align","size",
  "max_repr_align","unadjusted_abi_align","trivial_abi","randomization_seed"];

function record(body:Row,env:Captures){
  const fields=parts(inside(body),true),out:string[]=[];
  const missing=new Set(slots);
  for(const row of fields){
    const key=row[0];
    need(missing.delete(key),"layout slot "+key);
    if(row.length===1){
      need(["largest_niche","align","size"].includes(key)&&env.initial?.includes(key),"missing local "+key);
      out.push(key);continue;
    }
    need(row[1]===":","layout value "+key);
    const value=row.slice(2);
    const roots:Record<string,string[]>={
      variants:["Variants"],fields:["FieldsShape","match"],backend_repr:["BackendRepr","layout"],
      largest_niche:["None","layout"],uninhabited:["true","false","layout"],align:["Align","parent"],
      size:["Size","layout"],max_repr_align:["None","parent"],unadjusted_abi_align:["Align","align","parent"],
      trivial_abi:["true","false","sized","parent"],randomization_seed:["Hash64"],
    };
    need(roots[key].includes(value[0]),"invalid initializer for "+key);
    for(const local of ["layout","parent","b_offset","scalar","combined_seed","randomization_seed","index","fields"]){
      if(value.includes(local)&&!(local==="index"&&value.includes("VariantIdx")))
        need(env.initial.includes(local),"unbound layout operand "+local);
    }
    const cases:[string,string][]=[
      ["Variants::Single{index:VariantIdx::new(0)}","{kind:Variants.Single,index:this.VariantIdx.new(0)}"],
      ["Variants::Single{index}","{kind:Variants.Single,index}"],["Variants::Empty","{kind:Variants.Empty}"],
      ["FieldsShape::Primitive","{tag:FieldsShape.Primitive}"],
      ["FieldsShape::Arbitrary{offsets:IndexVec::new(),in_memory_order:IndexVec::new(),}","{tag:FieldsShape.Arbitrary,offsets:[],in_memory_order:[]}"],
      ["FieldsShape::Arbitrary{offsets:[Size::ZERO,b_offset].into(),in_memory_order:[FieldIdx::new(0),FieldIdx::new(1)].into(),}",
        "{tag:FieldsShape.Arbitrary,offsets:[Size.ZERO,b_offset],in_memory_order:[this.FieldIdx.new(0),this.FieldIdx.new(1)]}"],
      ["FieldsShape::Arbitrary{offsets:layout.field_offsets.clone(),in_memory_order:layout.fields_in_memory_order.clone(),}",
        "{tag:FieldsShape.Arbitrary,offsets:layout.field_offsets.slice(),in_memory_order:layout.fields_in_memory_order.slice()}"],
      ["match NonZero::new(fields){Some(fields)=>FieldsShape::Union(fields),None=>FieldsShape::Arbitrary{offsets:IndexVec::new(),in_memory_order:IndexVec::new(),},}",
        "count?{tag:FieldsShape.Union,data:count}:{tag:FieldsShape.Arbitrary,offsets:[],in_memory_order:[]}"],
      ["BackendRepr::Memory{sized}","{tag:BackendRepr.Memory,sized}"],
      ["BackendRepr::Memory{sized:true}","{tag:BackendRepr.Memory,sized:true}"],
      ["BackendRepr::Scalar(scalar)","{tag:BackendRepr.Scalar,data:scalar}"],
      ["BackendRepr::ScalarPair{a,b,b_offset}","{tag:BackendRepr.ScalarPair,a,b,b_offset}"],
      ["Hash64::new(0)","Hash64.new(0n)"],
      ["layout.largest_niche","layout.largest_niche===None?None:new Niche(layout.largest_niche.offset,layout.largest_niche.value,layout.largest_niche.valid_range.clone())"],
    ];
    const literal=["None","true","false","align","sized","Size::ZERO","Align::ONE","Hash64::ZERO","Hash64::new(randomization_seed)","Hash64::new(combined_seed)",
      "layout.backend_repr","layout.uninhabited","layout.size","parent.align","parent.max_repr_align","parent.unadjusted_abi_align","parent.trivial_abi"];
    for(const k of literal)cases.push([k,k.replace("::",".")]);
    const match=cases.find(([p])=>bind(value,p));
    need(match,"unsupported layout initializer "+value.join(" "));
    out.push(key+": "+match[1]);
  }
  need(!missing.size,"incomplete layout record");
  return out.map(line=>"            "+line+",").join("\n");
}

const methods:[string,string][]=[
  [`pub fn @name(sized: bool) -> Self {
LayoutData @@body }`,
`    @name(sized: bool):Self<FieldIdx,VariantIdx> {`],
  [`pub fn @name() -> Self {
LayoutData @@body }`,
`    @name():Self<FieldIdx,VariantIdx> {`],
  [`pub fn @name<C: HasDataLayout>(cx: &C, scalar: Scalar) -> Self {
let largest_niche = Niche::from_scalar(cx, Size::ZERO, scalar);
let size = scalar.size(cx);
let align = scalar.default_align(cx);
let range = scalar.valid_range(cx);
let randomization_seed = size
.bytes()
.wrapping_add(
match scalar.primitive() {
Primitive::Int(_, Signedness::Signed) => 1,
Primitive::Int(_, Signedness::Unsigned) => 2,
Primitive::Float(_) => 3,
Primitive::Pointer(_) => 4,
Primitive::Bool => 5,
} << 32,
)
.wrapping_add((range.start as u64).rotate_right(16))
.wrapping_add((range.end as u64).rotate_right(16));
LayoutData @@body }`,
`    @name<C extends HasDataLayout>(cx: C, scalar: Scalar):Self<FieldIdx,VariantIdx> {
        let largest_niche = Niche.from_scalar(cx, Size.ZERO, scalar);
        let size = scalar.size(cx);
        let align = scalar.default_align(cx);
        let range = scalar.valid_range_of(cx);
        let value:Primitive=scalar.primitive();
        let [kind, ,sign]=value.raw
        let seed:bigint
        switch(kind){
            case "Int":seed=sign===Signedness.Signed?1n:2n;break
            case "Float":seed=3n;break
            case "Pointer":seed=4n;break
            case "Bool":seed=5n;break
        }
        let randomization_seed=wrapping_add(wrapping_add(wrapping_add(size.bytes(),BigInt(seed)<<32n),
             rotate_right(range.start,16n)),rotate_right(range.end,16n));`],
  [`pub fn @name<C: HasDataLayout>(cx: &C, a: Scalar, b: Scalar) -> Self {
let dl = cx.data_layout();
let b_align = b.default_align(dl);
let align = a.default_align(dl).max(b_align);
let b_offset = a.size(dl).align_to(b_align);
let size = (b_offset + b.size(dl)).align_to(align);
let largest_niche = Niche::from_scalar(dl, b_offset, b)
.into_iter()
.chain(Niche::from_scalar(dl, Size::ZERO, a))
.max_by_key(|niche| niche.available(dl));
let combined_seed = a.size(dl).bytes().wrapping_add(b.size(dl).bytes());
LayoutData @@body }`,
`    @name<C extends HasDataLayout>(cx: C, a: Scalar, b: Scalar):Self<FieldIdx,VariantIdx> {
        let dl = cx.data_layout();
        let b_align = b.default_align(dl);
        let align = a.default_align(dl).max(b_align);
        let b_offset = a.size(dl).align_to(b_align);
        let size = b_offset.add(b.size(dl)).align_to(align);
        let largest_niche = chain(Niche.from_scalar(dl, b_offset, b)
            ,Niche.from_scalar(dl, Size.ZERO, a))
            .max_by_key(niche=> niche.available(dl));
        let combined_seed = wrapping_add(a.size(dl).bytes(),b.size(dl).bytes());`],
  [`pub fn @name(index: VariantIdx, fields: usize) -> Self {
LayoutData @@body }`,
`    @name(index: VariantIdx, fields: usize):Self<FieldIdx,VariantIdx> {
        let count=NonZero.new(fields);`],
  [`pub fn @name(parent: &Self, index: VariantIdx) -> Self {
let layout = match &parent.variants {
Variants::Multiple { variants, .. } => &variants[index],
_ => panic!("Expected multi-variant layout in \`Layout::for_variant\`"),
};
Self @@body }`,
`    @name(parent: Self<FieldIdx,VariantIdx>, index: VariantIdx):Self<FieldIdx,VariantIdx> {
        const {variants}=parent;
        if(variants.kind!==Variants.Multiple)panic("Expected multi-variant layout in \`Layout::for_variant\`")
        let layout=variants.variants[index];
        if(!layout)throw RangeError("invalid variant index")`],
];

export function layoutConstructors(tokens:Row,open:(()=>RecordIndex)|undefined){
  if(!open||!["LayoutData","FieldsShape","NonZero","Hash64","IndexVec","BackendRepr"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,`use std::num::NonZero;use rustc_hashes::Hash64;use rustc_index::{Idx,IndexVec};
    use crate::{Align,BackendRepr,FieldsShape,HasDataLayout,LayoutData,Niche,Primitive,Scalar,Signedness,Size,Variants,};`))return;
  need(items.length===1,"layout impl");
  const item=items[0],decl=read(item.body,"impl<FieldIdx:Idx,VariantIdx:Idx> LayoutData<FieldIdx,VariantIdx> @@impl");
  const rows=inside(decl.impl),names:string[]=[],out:string[]=[];
  for(let i=0;i<rows.length;){
    const end=itemEnd(rows,i);
    need(end>i,"layout method");
    const row=rows.slice(i,end);
    const match=methods.find(([pat])=>bind(row,pat));
    need(match,"unsupported layout method "+row[2]);
    const env=read(row,match[0]);
    names.push(env.name[0]);
    const prefix=print(env,match[1]);
    const fields=record(env.body,{...env,initial:row.slice(0,row.length-env.body.length-1)});
    out.push(prefix+"\n        return {\n"+fields+"\n        }\n    }");
    i=end;
  }
  distinct(names.concat("constructor","FieldIdx","VariantIdx"));
  need(out.length,"empty layout impl");
  const {data,layout}=layoutComponents(open());
  return [...header,`import {NonZero,Idx,Index,bool,usize,None,panic,rotate_right,wrapping_add,chain} from "@rc2ts/compat/niche";
import {Hash64} from "rustc_hashes"
import {Align,BackendRepr,FieldsShape,HasDataLayout,Primitive,Scalar,Signedness,Size,Variants} from "${data}"
import {Niche,LayoutData as Self} from "${layout}"`,"",...item.docs,...item.comments,
    `export class LayoutData<FieldIdx extends Idx,VariantIdx extends Idx>{
    constructor(readonly FieldIdx:Index<FieldIdx>,readonly VariantIdx:Index<VariantIdx>){}`,...out,"}",...footer].join("\n").trimEnd()+"\n";
}

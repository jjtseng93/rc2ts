// Project the scalar constructors' shared data without claiming that all
// the independent layout queries have been translated. A supplied Primitive
// has both its tagged payload (raw) and its target-specific size operation.
// valid_range_of distinguishes the method from Initialized.valid_range.
import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {read} from "./choice-head";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function layoutComponents(ctx:RecordIndex){
  const s=ctx.scope,abi=definition(s,"LayoutData","struct","rustc_abi");
  const hash=definition(s,"Hash64","struct","rustc_hashes");
  const vec=definition(s,"IndexVec","struct","rustc_index::vec");
  signature(vec,"pub const fn new()->Self{IndexVec::from_raw(Vec::new())}");
  signature(vec,"pub const fn from_raw(raw:Vec<T>)->Self{IndexVec{raw,_marker:PhantomData}}");
  definition(s,"Idx","trait","rustc_index::idx");
  need(/^(?:std|core)::num::(?:nonzero::)?NonZero$/.test(s.find(["NonZero"])?.external??""),"nonzero provider");
  for(const id of ["Align","Niche","Size"])definition(s,id,"struct",abi.id);
  for(const id of ["BackendRepr","FieldsShape","Primitive","Scalar","Signedness","Variants"])definition(s,id,"enum",abi.id);
  definition(s,"HasDataLayout","trait",abi.id);
  const wraps=definition(abi,"WrappingRange","struct",abi.id+"::wrapping_range");
  for(const id of ["Some","None","Option","assert","panic"])need(abi.prelude(id)&&s.prelude(id),"layout prelude "+id);
  for(const sig of [
    "pub enum BackendRepr { Scalar(Scalar), ScalarPair { a: Scalar, b: Scalar, b_offset: Size, }, SimdScalableVector { element: Scalar, count: BackendLaneCount, number_of_vectors: NumScalableVectors, }, SimdVector { element: Scalar, count: BackendLaneCount, }, Memory { sized: bool, }, }",
    "pub enum FieldsShape<FieldIdx: Idx> { Primitive, Union(NonZero<usize>), Array { stride: Size, count: u64 }, Arbitrary { offsets: IndexVec<FieldIdx, Size>, in_memory_order: IndexVec<u32, FieldIdx>, }, }",
    "pub enum Variants<FieldIdx: Idx, VariantIdx: Idx> { Empty, Single { index: VariantIdx, }, Multiple { tag: Scalar, tag_encoding: TagEncoding<VariantIdx>, tag_field: FieldIdx, variants: IndexVec<VariantIdx, VariantLayout<FieldIdx>>, }, }",
    "pub enum TagEncoding<VariantIdx: Idx> { Direct, Niche { untagged_variant: VariantIdx, niche_variants: RangeInclusive<VariantIdx>, niche_start: u128, }, }",
    "pub enum Scalar { Initialized { value: Primitive, valid_range: WrappingRange, }, Union { value: Primitive, }, }",
    "pub enum Primitive { Bool, Int(Integer, Signedness), Float(Float), Pointer(AddressSpace), }",
    "pub fn size<C:HasDataLayout>(self,cx:&C)->Size{use Primitive::*;",
    "pub fn primitive(&self)->Primitive{",
    "pub fn default_align(self,cx:&impl HasDataLayout)->Align{",
    "pub fn size(self,cx:&impl HasDataLayout)->Size{",
    "pub fn valid_range(&self,cx:&impl HasDataLayout)->WrappingRange{",
    "impl HasDataLayout for TargetDataLayout{",
    "pub struct NumScalableVectors(pub u8);",
    "pub struct BackendLaneCount(NonZero<u16>);",
  ])signature(abi,sig);
  need(abi.find(["Hash64"])?.owner===hash&&abi.find(["IndexVec"])?.owner===vec,"layout field owners");
  const h=ctx.load(hash),w=ctx.load(wraps);
  need(h?.includes("new(n: u64): Hash64")&&h.includes("get ZERO(): Hash64")&&
    w?.includes("export class WrappingRange")&&w.includes('from "@/rustc_abi/scalars"'),"layout scalar dependencies");
  ctx.link(hash,"rustc_hashes");ctx.link(wraps);
  const stem=basename(abi.file,".rs"),rangePath="./"+basename(wraps.file,".rs");
  const brand=ctx.typeImport(s,["crate","Niche"],true);
  need(ctx.typeImport(s,["crate","BackendLaneCount"],true)===brand,"layout type imports");
  const tokens=abi.source().tokens;
  const block=(name:string,last?:string)=>{
    const a=tokens.findIndex((t,i)=>t===name&&tokens[i-1]==="struct"&&tokens[i-2]==="pub");
    const b=last?tokens.findIndex((t,i)=>i>=a&&t===last&&tokens[i-1]==="fn"):a;
    need(a>=2&&b>=a,"missing layout record "+name);
    return tokens.slice(a-2,groupEnd(tokens,tokens.indexOf("{",b))).concat(last?["}"]:[]);
  };
  const source=[...block("Niche","available"),...block("LayoutData"),...block("VariantLayout")];
  read(source,`pub struct Niche {
pub offset: Size,
pub value: Primitive,
pub valid_range: WrappingRange,
}
impl Niche {
pub fn from_scalar<C: HasDataLayout>(cx: &C, offset: Size, scalar: Scalar) -> Option<Self> {
let Scalar::Initialized { value, valid_range } = scalar else { return None };
let niche = Niche { offset, value, valid_range };
if niche.available(cx) > 0 { Some(niche) } else { None }
}
pub fn available<C: HasDataLayout>(&self, cx: &C) -> u128 {
let Self { value, valid_range: v, .. } = *self;
let size = value.size(cx);
assert!(size.bits() <= 128);
let max_value = size.unsigned_int_max();
let niche = v.end.wrapping_add(1)..v.start;
niche.end.wrapping_sub(niche.start) & max_value
}
}
pub struct LayoutData<FieldIdx: Idx, VariantIdx: Idx> {
pub fields: FieldsShape<FieldIdx>,
pub variants: Variants<FieldIdx, VariantIdx>,
pub backend_repr: BackendRepr,
pub largest_niche: Option<Niche>,
pub uninhabited: bool,
pub align: Align,
pub size: Size,
pub max_repr_align: Option<Align>,
pub unadjusted_abi_align: Align,
pub trivial_abi: bool,
pub randomization_seed: Hash64,
}
pub struct VariantLayout<FieldIdx: Idx> {
pub size: Size,
pub backend_repr: BackendRepr,
pub field_offsets: IndexVec<FieldIdx, Size>,
fields_in_memory_order: IndexVec<u32, FieldIdx>,
largest_niche: Option<Niche>,
uninhabited: bool,
}`);
  const tags=["BackendRepr","FieldsShape","Variants","TagEncoding"].map(name=>variantTags(abi,name)).join("\n");
  ctx.provide(abi,"data",`import {Align,Size,Signedness,type Primitive as Value,type TargetDataLayout} from "@/rustc_abi/scalars"
import type {Option,NonZero,usize,u32,u64,u8,u128,IndexVec,RangeInclusive,Cases} from "@rc2ts/compat"
import type {Niche as Bound,BackendLaneCount} from "${brand}"
import type {Hash64} from "rustc_hashes"
import type {VariantLayout} from "./${stem}.layout"
import type {WrappingRange} from "${rangePath}"
export {Align,Size,Signedness,type WrappingRange,type IndexVec,type u32,type Hash64}
export type {Idx} from "@rc2ts/compat/niche";
export {u128,Option,Some,None,assert} from "@rc2ts/compat"
declare module "./${stem}.layout" {
    interface Niche extends Bound {}
}
export interface HasDataLayout{data_layout():TargetDataLayout & HasDataLayout}
export type Primitive={readonly raw:Readonly<Value>;size(cx:HasDataLayout):Size}
export type Scalar=Cases<{
  Initialized:{value:Primitive,valid_range:WrappingRange},
  Union:{value:Primitive}
}>&{
  primitive():Primitive
  size(cx:HasDataLayout):Size
  default_align(cx:HasDataLayout):Align
  valid_range_of(cx:HasDataLayout):WrappingRange
}
${tags}
export type Backend=Cases<{
  Scalar:[Scalar],
  ScalarPair:{a:Scalar,b:Scalar,b_offset:Size},
  SimdScalableVector:{element:Scalar,count:BackendLaneCount,number_of_vectors:readonly [u8]},
  SimdVector:{element:Scalar,count:BackendLaneCount},
  Memory:{sized:boolean}
},typeof BackendRepr>
type Encoding<VariantIdx>=Cases<{
  Direct:[],Niche:{untagged_variant:VariantIdx,niche_variants:RangeInclusive<VariantIdx>,niche_start:u128}
},typeof TagEncoding>
export type FieldsShapeData<FieldIdx>=Cases<{
    Primitive:[],Union:[NonZero<usize>],Array:{stride:Size,count:u64},
    Arbitrary:{offsets:IndexVec<FieldIdx,Size>,in_memory_order:IndexVec<u32,FieldIdx>}
  },typeof FieldsShape>
export type VariantsData<FieldIdx extends number,VariantIdx extends number>=Cases<{
    Empty:[],Single:{index:VariantIdx},
    Multiple:{tag:Scalar,tag_encoding:Encoding<VariantIdx>,tag_field:FieldIdx,variants:IndexVec<VariantIdx,VariantLayout<FieldIdx>>}
  },typeof Variants,"kind">
`);
  // Private storage keeps value.size monomorphic across different caller
  // classes. The public read/write property still exposes the original field.
  const out=`import {Size,HasDataLayout,Primitive,Scalar,WrappingRange,u128,Idx,Hash64,Align,u32,IndexVec,FieldsShapeData as FieldsShape,VariantsData as Variants,Backend as BackendRepr,Option,Some,None,assert} from "./${stem}.data"
export class Niche{
    #value;
    constructor(public offset:Size,value:Primitive,public valid_range:WrappingRange){this.#value=value}
    get value(){return this.#value}
    set value(v:Primitive){this.#value=v}
    public static from_scalar<C extends HasDataLayout>(cx:C,offset:Size,scalar:Scalar):Option<Niche>{
        if(scalar.tag!="Initialized"){return None};
        let {value,valid_range}=scalar;
        let niche=new Niche(offset,value,valid_range.clone());
        if(niche.available(cx)>0n){return Some(niche)}else{return None}
    }
    public available<C extends HasDataLayout>(cx:C):u128{
        let {value,valid_range:v}=this;
        let size=value.size(cx);
        assert(size.bits()<=128n);
        let max_value=size.unsigned_int_max();
        let niche={start:u128.wrapping_add(v.end,1n),end:v.start};
        return u128.wrapping_sub(niche.end,niche.start)&max_value
    }
}

export interface LayoutData<FieldIdx extends Idx,VariantIdx extends Idx>{
    fields:FieldsShape<FieldIdx>,
    variants:Variants<FieldIdx,VariantIdx>,
    backend_repr:BackendRepr,
    largest_niche:Option<Niche>,
    uninhabited:boolean,
    align:Align,
    size:Size,
    max_repr_align:Option<Align>,
    unadjusted_abi_align:Align,
    trivial_abi:boolean,
    randomization_seed:Hash64,
}
export interface VariantLayout<FieldIdx extends Idx>{
    size:Size,
    backend_repr:BackendRepr,
    field_offsets:IndexVec<FieldIdx,Size>,
    fields_in_memory_order:IndexVec<u32,FieldIdx>,
    largest_niche:Option<Niche>,
    uninhabited:boolean,
}
`;
  checkSimilarity(abi.id+"::LayoutData",source.join(" "),out);
  ctx.provide(abi,"layout",out);
  return {data:ctx.relative(abi,"data"),layout:ctx.relative(abi,"layout")};
}

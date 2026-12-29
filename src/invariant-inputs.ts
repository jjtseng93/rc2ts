import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// Resolve the operations on borrowed context, scalar and layout data.
// Deref, field lookup, by-value copying and the layout formatter are
// emitted alongside the consuming validator and included in its score.
export function invariantInputs(ctx:RecordIndex,d:Directives,debug:boolean){
  const s=ctx.scope;
  const uses=["std::assert_matches",...["BackendRepr","FieldsShape","Scalar","Size","TagEncoding","Variants"].map(k=>"rustc_abi::"+k),
    "rustc_middle::ty","rustc_middle::ty::TypeVisitableExt","rustc_middle::ty::layout::HasTyCtxt","rustc_middle::ty::layout::LayoutCx",
    "rustc_middle::ty::layout::TyAndLayout","rustc_span::bug"];
  need(!d.modules.length&&d.uses.length===uses.length&&d.uses.every((u,i)=>!u.glob&&!u.vis&&!u.extern&&
    u.path.join("::")===uses[i]&&u.local===u.path.at(-1)),"layout sanity imports");
  const abi=definition(s,"BackendRepr","enum","rustc_abi"),layout=definition(s,"LayoutCx","struct","rustc_middle::ty::layout");
  const structs=definition(s,"rustc_abi::TyAndLayout","struct","rustc_abi::layout::ty");
  const sty=definition(s,"ty::TyKind","type","rustc_middle::ty::sty"),kinds=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const visitor=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  definition(s,"TyAndLayout","type",layout.id);
  definition(s,"HasTyCtxt","trait",layout.id);
  definition(s,"Size","struct",abi.id);
  for(const name of ["Scalar","TagEncoding","FieldsShape","Variants"])definition(s,name,"enum",abi.id);
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros"&&s.macro(["assert_matches"])?.owner.id==="core::macros"&&
    ["assert_eq","assert","panic","matches","cfg","None","Some"].every(k=>s.prelude(k)),"layout macros");
  signature(abi,`pub enum BackendRepr{
    Scalar(Scalar),ScalarPair{a:Scalar,b:Scalar,b_offset:Size,},
    SimdScalableVector{element:Scalar,count:BackendLaneCount,number_of_vectors:NumScalableVectors,},
    SimdVector{element:Scalar,count:BackendLaneCount,},Memory{sized:bool,},}`);
  signature(abi,`pub enum Variants<FieldIdx:Idx,VariantIdx:Idx>{
    Empty,Single{index:VariantIdx,},Multiple{tag:Scalar,tag_encoding:TagEncoding<VariantIdx>,tag_field:FieldIdx,
    variants:IndexVec<VariantIdx,VariantLayout<FieldIdx>>,},}`);
  signature(abi,`pub enum FieldsShape<FieldIdx:Idx>{
    Primitive,Union(NonZero<usize>),Array{stride:Size,count:u64},
    Arbitrary{offsets:IndexVec<FieldIdx,Size>,in_memory_order:IndexVec<u32,FieldIdx>,},}`);
  signature(abi,`pub enum TagEncoding<VariantIdx:Idx>{Direct,
    Niche{untagged_variant:VariantIdx,niche_variants:RangeInclusive<VariantIdx>,niche_start:u128,},}`);
  for(const method of [
    "pub const ZERO:Size=Size{raw:0};","pub fn bytes(self)->u64","pub const fn bytes(self)->u64",
    "pub fn align_to(self,align:Align)->Size","pub fn unsigned_int_max(&self)->u128","impl Mul<u64> for Size{",
    "pub fn obj_size_bound(&self)->u64","pub fn offset(&self,i:usize)->Size","pub fn count(&self)->usize","pub fn as_u64(self)->u64",
    "pub fn default_align(self,cx:&impl HasDataLayout)->Align","pub fn size(self,cx:&impl HasDataLayout)->Size",
    "pub fn scalar_size<C:HasDataLayout>(&self,cx:&C)->Option<Size>",
    "pub fn scalar_platform_align<C:HasDataLayout>(&self,cx:&C)->Option<Align>",
    ...["is_zst","is_1zst","has_trivial_abi","is_uninhabited","has_fields"].map(k=>"pub fn "+k+"(&self)->bool"),
  ])signature(abi,method);
  signature(layout,"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
  signature(layout,"pub struct LayoutCx<'tcx>{pub calc:abi::LayoutCalculator<TyCtxt<'tcx>>,pub typing_env:ty::TypingEnv<'tcx>,}");
  signature(layout,"fn tcx(&self)->TyCtxt<'tcx>;");
  signature(layout,"fn ty_and_layout_field(this:TyAndLayout<'tcx>,cx:&C,i:usize)->TyAndLayout<'tcx>");
  signature(structs,"pub struct TyAndLayout<'a,Ty>{pub ty:Ty,pub layout:Layout<'a>,}");
  signature(structs,`impl<'a,Ty>Deref for TyAndLayout<'a,Ty>{
    type Target=&'a LayoutData<FieldIdx,VariantIdx>;fn deref(&self)->&&'a LayoutData<FieldIdx,VariantIdx>{&self.layout.0.0}}`);
  signature(structs,`impl<'a,Ty:fmt::Display>fmt::Debug for TyAndLayout<'a,Ty>{
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{
      f.debug_struct("TyAndLayout").field("ty",&format_args!("{}",self.ty)).field("layout",&self.layout).finish()}}`);
  signature(structs,`pub fn field<C>(self,cx:&C,i:usize)->Self where Ty:TyAbiInterface<'a,C>,{Ty::ty_and_layout_field(self,cx,i)}`);
  for(const [k,t] of [["align","Align"],["size","Size"],["backend_repr","BackendRepr"],["fields","&'a FieldsShape<FieldIdx>"],
    ["variants","&'a Variants<FieldIdx,VariantIdx>"]])signature(structs,"pub fn "+k+"(self)->"+t+"{"+(t.startsWith("&")?"&":"")+"self.0.0."+k+"}");
  signature(sty,"pub fn is_enum(self)->bool");
  signature(sty,"pub fn variant_range(self,tcx:TyCtxt<'tcx>)->Option<Range<VariantIdx>>");
  signature(sty,"pub fn discriminant_for_variant(self,tcx:TyCtxt<'tcx>,variant_index:VariantIdx,)->Option<Discr<'tcx>>");
  signature(visitor,"fn has_param(&self)->bool{self.has_type_flags(TypeFlags::HAS_PARAM)}");
  signature(kinds,"UnsafeBinder(UnsafeBinderInner<I>),");
  const ty=sty.parent?.();
  signature(ty?.child("fold"),"pub fn instantiate_bound_regions_with_erased<T>(self,value:Binder<'tcx,T>)->T");
  signature(ty?.child("inhabitedness"),"pub fn is_privately_uninhabited(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>,)->bool");
  signature(ty?.child("inhabitedness"),"pub fn is_opsem_inhabited(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->bool");
  const tags=["BackendRepr","FieldsShape","Variants","TagEncoding"].map(n=>variantTags(abi,n));
  return ctx.provide(s,"inputs",`import type {TyAndLayout} from "./${basename(s.file,".rs")}"
export const debug_assertions=${debug}
${tags.join("\n")}
${variantTags(kinds,"TyKind","ty")}
export interface Debug {debug(pretty:boolean):string}
export interface Measure {bytes():bigint}
export const Size={ZERO:0n}
export interface Size extends Measure {
    align_to(align:Measure):Size
    mul(count:bigint):Size
    unsigned_int_max():bigint
}
export interface Scalar { size(cx:LayoutCx):Size; default_align(cx:LayoutCx):Measure }
export interface Index{as_u32():number}
export interface Range{contains(index:Index):boolean}
export interface Variant extends Debug {
    size:Size
    backend_repr:Repr
    is_uninhabited():boolean
    has_fields():boolean
}
export type Repr={
    scalar_size(cx:LayoutCx):Size|null
    scalar_platform_align(cx:LayoutCx):Measure|null
}&(
    {kind:BackendRepr.Scalar,value:Scalar}
    |{kind:BackendRepr.ScalarPair,a:Scalar,b:Scalar,b_offset:Size}
    |{kind:BackendRepr.SimdVector,element:Scalar,count:{as_u64():bigint}}
    |{kind:BackendRepr.SimdScalableVector|BackendRepr.Memory})
export type VariantLayout=
    {kind:Variants.Empty}
    |{kind:Variants.Single,index:Index}
    |{kind:Variants.Multiple,tag:Scalar,tag_encoding:{kind:TagEncoding.Direct}
        |{kind:TagEncoding.Niche,niche_start:bigint,untagged_variant:Index,niche_variants:Range},
        variants:{iter():readonly Variant[];iter_enumerated():readonly {idx:Index,variant:Variant}[]}}
export interface Layout extends Debug{
    size():Size
    align():Measure
    fields():{kind:FieldsShape,count():number,offset(i:number):Size}
    backend_repr():Repr
    variants():VariantLayout
    is_zst():boolean
    is_1zst():boolean
    has_trivial_abi():boolean
    is_uninhabited():boolean
}
export interface TyCtxt {
    data_layout:{obj_size_bound():bigint}
    instantiate_bound_regions_with_erased(value:object):Ty
}
export interface HasTyCtxt{tcx():TyCtxt}
export interface LayoutCx extends HasTyCtxt{typing_env:object}
export interface TypeVisitableExt{has_param():boolean}
export interface Ty extends TypeVisitableExt,Debug{
    display():string
    kind():{tag:ty.UnsafeBinder,value:{into():object}}|{tag:Exclude<ty,ty.UnsafeBinder>}
    ty_and_layout_field(this_:TyAndLayout,cx:LayoutCx,i:number):{ty:Ty,layout:Layout}
    is_enum():boolean
    is_privately_uninhabited(tcx:TyCtxt,env:object):boolean
    is_opsem_inhabited(tcx:TyCtxt,env:object):boolean
    variant_range(tcx:TyCtxt):Range|null
    discriminant_for_variant(tcx:TyCtxt,index:Index):{val:bigint}|null
}
export function unwrap<T>(value:T|null):T{
    if(value===null)throw Error("called Option.unwrap() on a None value")
    return value
}
export function bug(msg:string,layout:TyAndLayout,a?:bigint|Variant,b?:bigint):never{
    if(typeof a==="bigint")msg=msg.replace("{}",()=>String(a)).replace("{}",()=>String(b))
    else if(a){
        const [first,second]=msg.split("{:#?}")
        throw Error(first+a.debug(true)+second.replace("{layout:#?}",()=>layout.debug(true)))
    }
    throw Error(msg.replace("{layout:#?}",()=>layout.debug(true)))
}
function typeMessage(msg:string,subject:Ty,other?:Ty){
        const parts=msg.split("{}")
        if(parts.length===1)return msg.replace("{:?}",()=>subject.debug(false))
        return parts[0]+subject.display()+parts[1]+(other?other.display()+parts[2]:"")
}
export function assert_ty(ok:boolean,msg:string,subject:Ty,other?:Ty){
    if(!ok)throw Error(typeMessage(msg,subject,other))
}
export function panic_ty(msg:string,subject:Ty):never{throw Error(typeMessage(msg,subject))}
function message(msg:string,subject:TyAndLayout){
    if(msg.includes("{layout:?}"))return msg.replace("{layout:?}",()=>subject.debug(false))
    if(msg.includes("{layout:#?}"))return msg.replace("{layout:#?}",()=>subject.debug(true))
    return msg.replace("{inner:#?}",()=>subject.debug(true))
}
export function panic(msg:string,subject:TyAndLayout):never{throw Error(message(msg,subject))}
export function assert(ok:boolean,msg="assertion failed",subject?:TyAndLayout){
    if(!ok)throw Error(subject?message(msg,subject):msg)
}
export function assert_eq(a:bigint,b:bigint,msg="assertion failed",subject?:TyAndLayout){
    if(a!==b)throw Error((subject?message(msg,subject):msg)+"\\n left: "+String(a)+"\\nright: "+String(b))
}
export function assert_matches(v:object|null|number,pattern:number|null,msg:string,subject:TyAndLayout){
    if(v!==pattern)panic(msg,subject)
}
`);
}

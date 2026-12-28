// Only the parts of externally supplied MIR and layout values actually
// inspected by a query. No local layout computation or MIR construction.
import {ensure} from "./body-inputs";
import {signature} from "./lint-handler";
import {find,same,operation,entries} from "./query-contract";
import {decl} from "./receiver-types";
import {shape} from "./record-repetitions";
import type {RecordBinding,RecordIndex} from "./record-index";
import {parts} from "./item-syntax";

function field(b:RecordBinding,text:string){
  const {row,start}=decl(b);
  ensure(b.kind==="struct"&&parts(row.slice(row.indexOf("{",start)+1,-1)).some(f=>shape(f,text)),"missing field "+text);
}
export function iteratorInput(ctx:RecordIndex){
  const s=ctx.scope,cx=find(s,"TyCtxt"),env=find(s,"ty::TypingEnv"),ty=find(s,"ty::Ty"),adt=find(s,"AdtDef");
  const place=find(s,"Place"),ref=find(s,"PlaceRef"),elem=find(s,"ProjectionElem"),decls=find(s,"HasLocalDecls");
  const stmt=ref.owner,kind=find(s,"ty::TyKind"),concrete=find(kind.owner,"ir::TyKind"),align=find(s,"Align");
  const life="<'tcx>";
  for(const b of [cx,decls,place,find(s,"PlaceElem"),ty])same(stmt,b.name,b);
  same(place.owner,elem.name,elem);same(place.owner,ty.name,ty);
  signature(place.owner,"pub type PlaceElem<'tcx>=ProjectionElem<Local,Ty<'tcx>>;");
  signature(decls.owner,"pub trait HasLocalDecls<'tcx>{fn local_decls(&self)->&LocalDecls<'tcx>;}");
  signature(decls.owner,"impl<'tcx> HasLocalDecls<'tcx> for Body<'tcx>{#[inline]fn local_decls(&self)->&LocalDecls<'tcx>{&self.local_decls}}");
  signature(decls.owner,"pub type LocalDecls<'tcx>=IndexSlice<Local,LocalDecl<'tcx>>;");
  field(find(decls.owner,"LocalDecl"),"pub ty:Ty<'tcx>");
  const handle=ctx.typeImport(s,["rustc_middle","ty","Ty"],true);
  field(find(stmt,"PlaceTy"),"pub ty:Ty<'tcx>");
  operation(place,stmt,life,"fn iter_projections(self,)->impl Iterator<Item=(PlaceRef<'tcx>,PlaceElem<'tcx>)>+DoubleEndedIterator");
  operation(place,stmt,life,"fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  operation(ref,stmt,life,"fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  same(kind.owner,"AdtDef",adt);same(kind.owner,"TyCtxt",cx);
  signature(kind.owner,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  operation(ty,kind.owner,life,"fn kind(self)->TyKind<'tcx>");
  operation(ty,kind.owner,life,"fn ty_adt_def(self)->Option<AdtDef<'tcx>>");
  operation(adt,adt.owner,life,"fn repr(self)->ReprOptions");
  operation(adt,adt.owner,life,"fn descr(self)->&'static str");
  const repr=find(adt.owner,"ReprOptions");
  same(repr.owner,"Align",align);
  field(repr,"pub pack:Option<Align>");
  ensure(decl(align).attrs.some(a=>a[0]==="derive"&&a.includes("Ord")&&a.includes("Copy")),"unordered alignment");
  signature(align.owner,"pub struct Align{pow2:u8,}");
  operation(align,align.owner,"","const fn bytes(self)->u64");
  signature(align.owner,"pub const fn bytes(self)->u64{1 << self.pow2}");
  const util=ty.owner.child("util");ensure(util,"missing codegen operations");
  same(util,"Ty",ty);same(util,"ty::TypingEnv",env);
  operation(cx,util,life,"fn struct_tail_for_codegen(self,ty:Ty<'tcx>,typing_env:ty::TypingEnv<'tcx>,)->Ty<'tcx>");
  same(env.owner,"TyCtxt",cx);
  operation(env,env.owner,life,"fn as_query_input<T>(self,value:T)->PseudoCanonicalInput<'tcx,T> where T:TypeVisitable<TyCtxt<'tcx>>,");
  signature(env.owner,"pub struct PseudoCanonicalInput<'tcx,T>{pub typing_env:TypingEnv<'tcx>,pub value:T,}");
  const method=cx.owner.generatedMethod(cx.name,"layout_of");
  ensure(method&&shape(method.signature,"(self,key:maybe_into_query_key!(ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>))->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>"),"unexpected layout query");
  const layout=find(s,"ty::layout::TyAndLayout"),abi=find(layout.owner,"rustc_abi::TyAndLayout");
  same(layout.owner,"Ty",ty);
  signature(layout.owner,"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
  signature(abi.owner,"impl<'a,Ty>Deref for TyAndLayout<'a,Ty>{type Target=&'a LayoutData<FieldIdx,VariantIdx>;");
  const data=find(abi.owner,"LayoutData");
  same(data.owner,"Align",align);field(data,"pub align:Align");
  signature(data.owner,"pub fn is_sized(&self)->bool{self.backend_repr.is_sized()}");
  const projection=entries(elem),kinds=entries(concrete);
  function tags(entries:Map<string,unknown>){return [...entries.keys()].map(t=>JSON.stringify(t)).join("|");}
  const types=`
import type {DoubleEnded} from "@rc2ts/host";
declare const $rust: unique symbol;
type Opaque<N extends string,L> = {readonly [$rust]:readonly [N,L]};
export interface Align {bytes():bigint}
export interface AdtDef<L> {repr():{pack:Align|null};descr():string}
export interface Ty<L> {ty_adt_def():AdtDef<L>|null; kind():{tag:${tags(kinds)}}}
export interface HasLocalDecls<L> {readonly local_decls:(()=>Opaque<"LocalDecls",L>) | readonly {ty:import("${handle}").Ty<L>}[]}
export interface PlaceRef<L> {ty(decls:HasLocalDecls<L>,tcx:TyCtxt<L>):{ty:Ty<L>}}
export type PlaceElem = {tag:${tags(projection)}};
export interface Place<L> extends PlaceRef<L> {iter_projections():DoubleEnded<[PlaceRef<L>,PlaceElem]>}
interface Input<L> {typing_env:ty.TypingEnv<L>;value:Ty<L>}
export namespace ty {interface TypingEnv<L> {as_query_input(value:Ty<L>):Input<L>}}
export interface Layout {align:Align;is_sized():boolean}
export interface TyCtxt<L> {
    struct_tail_for_codegen(t:Ty<L>,env:ty.TypingEnv<L>):Ty<L>;
    layout_of(input:Input<L>):{ok:true;value:Layout}|{ok:false;error:Opaque<"LayoutError",L>};
}
`;
  return {projection,kinds,reexport(name:string){
    const v=s.variant(["ty",name]);
    return v?.owner===concrete.owner&&v.name===concrete.name&&v.variant===name;
  },publish:()=>ctx.inputs(s,types.trimStart())};
}

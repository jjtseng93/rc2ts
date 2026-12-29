import {initMask} from "./allocation-mask";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {constructorInputs} from "./trait-constructors";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function allocationInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,paths=new Set(["rustc_abi::Size","rustc_abi::TyAndLayout","rustc_hir::Mutability",
    ...["AllocId","AllocInit","AllocRange","Allocation","ConstAllocation","Pointer","Scalar","alloc_range"]
      .map(n=>"rustc_middle::mir::interpret::"+n),
    "rustc_middle::ty::layout::HasTypingEnv","rustc_middle::ty::Ty","rustc_middle::ty::layout",
    "super::CompilerCtxt","super::Tables","crate::bridge::Allocation","crate::Bridge","crate::Error"]);
  for(const u of d.uses){
    const key=u.path.join("::");
    need(!u.vis&&!u.glob&&!u.extern&&paths.delete(key)&&u.local===(key==="crate::bridge::Allocation"?"_":u.path.at(-1)),
      "allocator import "+key+" as "+u.local);
  }
  need(!paths.size&&!d.modules.length&&["Option","Some","None","Result","Err","Ok","Vec"].every(n=>s.prelude(n))&&
    ["u8","u64"].every(n=>s.primitive(n)),"allocator prelude "+[...paths]);
  const b=s.find(["Bridge"]),t=s.find(["Tables"]),cx=s.find(["CompilerCtxt"]);
  need(b&&t&&cx,"bridge, tables and compiler context");
  const refs=constructorInputs(ctx,b,t,cx,"DefId","AllocId");
  signature(b.owner,"type Error:Error;");
  signature(b.owner,"type Allocation:Allocation<Self>;");
  const build=s.find(["crate","bridge","Allocation"])?.owner;
  need(build?.local&&s.find(["Error"])?.owner===build,"constructor contracts");
  signature(build,"pub trait Error{fn new(msg:String)->Self;fn from_internal<T:Debug>(err:T)->Self;}");
  signature(build,`pub trait Allocation<B:Bridge>{fn new<'tcx>(bytes:Vec<Option<u8>>,ptrs:Vec<(usize,rustc_middle::mir::interpret::AllocId)>,
    align:u64,mutability:rustc_middle::mir::Mutability,tables:&mut Tables<'tcx,B>,cx:&CompilerCtxt<'tcx,B>,)->Self;}`);
  signature(cx.owner,"impl<'tcx,B:Bridge> HasTypingEnv<'tcx> for CompilerCtxt<'tcx,B>{fn typing_env(&self)->ty::TypingEnv<'tcx>{");
  definition(s,"Size","struct","rustc_abi");
  definition(s,"TyAndLayout","struct","rustc_abi::layout::ty");
  definition(s,"Mutability","enum","rustc_ast_ir");
  definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"HasTypingEnv","trait","rustc_middle::ty::layout");
  definition(s,"layout::LayoutError","enum","rustc_middle::ty::layout");
  const mir=definition(s,"AllocId","struct","rustc_middle::mir::interpret");
  signature(mir,"pub fn global_alloc(self,id:AllocId)->GlobalAlloc<'tcx>{");
  signature(mir,"pub fn unwrap_memory(&self)->ConstAllocation<'tcx>{");
  const pointer=definition(s,"Pointer","struct",mir.id+"::pointer");
  signature(pointer,"pub fn new(provenance:Prov,offset:Size)->Self{");
  signature(pointer,"pub fn alloc_id(self)->AllocId{");
  const value=definition(s,"Scalar","enum",mir.id+"::value");
  signature(value,"pub fn from_pointer(ptr:Pointer<Prov>,cx:&impl HasDataLayout)->Self{");
  signature(value,"pub fn from_target_usize(i:u64,cx:&impl HasDataLayout)->Self{");
  signature(value,"pub fn size(self)->Size{");
  const alloc=definition(s,"Allocation","struct",mir.id+"::allocation");
  definition(s,"rustc_middle::mir::interpret::Allocation","struct",alloc.id);
  definition(s,"ConstAllocation","struct",alloc.id);
  definition(s,"AllocInit","enum",alloc.id);
  definition(s,"AllocRange","struct",alloc.id);
  definition(s,"alloc_range","fn",alloc.id);
  signature(alloc,"pub enum AllocInit{Uninit,Zero,}");
  signature(alloc,"pub struct ConstAllocation<'tcx>(pub Interned<'tcx,Allocation>);");
  signature(alloc,`pub fn new(size:Size,align:Align,init:AllocInit,mutability:Mutability,
     params:<Bytes as AllocBytes>::AllocParams,)->Self{`);
  signature(alloc,"pub fn write_scalar(&mut self,cx:&impl HasDataLayout,range:AllocRange,val:Scalar<Prov>,)->AllocResult{");
  signature(alloc,"pub fn inspect_with_uninit_and_ptr_outside_interpreter(&self,range:Range<usize>)->&[u8]{");
  signature(alloc,"pub fn init_mask(&self)->&InitMask{");
  signature(alloc,"pub fn provenance(&self)->&ProvenanceMap<Prov>{");
  signature(alloc,"pub fn size(&self)->Size{");
  signature(alloc.child("provenance_map"),"pub fn ptrs(&self)->&SortedMap<Size,CtfeProvenance>{");
  const mask=alloc.child("init_mask");
  need(mask,"initialization mask");
  const {path,ranges}=initMask(ctx,mask);
  const tyPath=ctx.typeImport(s,["rustc_middle","ty","Ty"],true);
  const idPath=ctx.typeImport(s,["rustc_middle","mir","interpret","AllocId"]);
  const mutability=ctx.typeImport(s,["rustc_middle","mir","Mutability"]);
  ctx.provide(s,"api",`import type {Bytes} from "@rc2ts/flow";
import {Size,Align} from "@/rustc_abi/scalars";
import type {Mutability} from "${mutability}";
import type {DebugValue} from "@rc2ts/collections";
import type {Result,u64} from "@rc2ts/compat";
import type {Bridge as Base,Tables} from "${refs.api}";
import type {CompilerCtxt as Context} from "${refs.ctxt}";
import type {Allocation as Build,Error} from "${ctx.relative(build)}";
import type {Ty} from "${tyPath}";
import type {AllocId as Id} from "${idPath}";
import type {InitMask} from "${path}";
import {AllocRange,alloc_range} from "${ranges}";
export {type Tables,type Ty,AllocRange,alloc_range};
export enum AllocInit {Uninit,Zero}
export interface Bridge extends Base{readonly Allocation:unknown;readonly Error:unknown}
export namespace layout {export type LayoutError<T>=DebugValue}
export interface TyAndLayout<T,U>{readonly ty:U;readonly size:Size;readonly align:Align}
export type AllocId=Id&{into():Provenance};
export interface Provenance{alloc_id():AllocId}
export interface Pointer{readonly provenance:Provenance;readonly offset:Size}
export interface Scalar{size():Size}
export interface DataLayout{
    readonly data_layout:{pointer_size():Size};
}
export interface Allocation{
    readonly align:Align;
    readonly mutability:Mutability;
    size():Size;
    write_scalar(cx:DataLayout,range:AllocRange,val:Scalar):Result<void,DebugValue>;
    inspect_with_uninit_and_ptr_outside_interpreter(start:number,end:number):Bytes;
    init_mask():InitMask;
    provenance():{ptrs():Iterable<{offset:Size;prov:Provenance}>};
}
export type ConstAllocation<T>=readonly [Allocation];
export interface CompilerCtxt<T,B extends Bridge> extends Context<T,B>{
    readonly tcx:DataLayout&{
        layout_of(input:Query<T>):Result<TyAndLayout<T,Ty<T>>,layout.LayoutError<T>>;
        global_alloc(id:AllocId):{unwrap_memory():ConstAllocation<T>};
    };
    typing_env():{as_query_input(ty:Ty<T>):Query<T>};
    readonly Allocation:{new:(size:Size,align:Align,init:AllocInit,mutability:Mutability,params:void)=>Allocation};
    readonly Pointer:{new:(prov:Provenance,offset:Size)=>Pointer};
    readonly Scalar:{
        from_pointer(ptr:Pointer,cx:DataLayout):Scalar;
        from_target_usize(i:u64,cx:DataLayout):Scalar;
    };
    readonly B:{readonly Error:Error<B["Error"]>;readonly Allocation:Build<B,B["Allocation"]>};
}
export interface Query<T>{readonly value:Ty<T>}
`);
  return {api:ctx.relative(s,"api"),mutability};
}

import {find,inputMethod,same} from "./query-contract";
import {signature,variantTags} from "./lint-handler";
import {mutableViews} from "./patch-env";
import {enumChoices} from "./walk-types";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function zstInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,root=s.parent?.();
  const names=new Set(["rustc_middle::mir::visit::*","rustc_middle::mir::*","rustc_middle::ty","rustc_middle::ty::Ty",
    "rustc_middle::ty::TyCtxt","crate::PassPolicy"]);
  for(const u of d.uses){
    const path=u.path.join("::")+(u.glob?"::*":"");
    need(!u.vis&&!u.extern&&names.delete(path)&&(u.glob||u.local===u.path.at(-1)),"zero-sized import "+path);
  }
  need(!names.size&&!d.modules.length&&root&&["Option","Some","None","Box","debug_assert"].every(k=>s.prelude(k)),"ZST imports");
  const mir=find(s,"Body").owner,op=mir.child("statement"),ty=find(s,"Ty").owner,tcx=find(s,"TyCtxt").owner;
  const ir=ty.find(["ClosureArgs"])?.owner.find(["crate","TyKind"])?.owner;
  need(mir.id==="rustc_middle::mir"&&op&&ir?.id==="rustc_type_ir::ty_kind","MIR type kinds");
  for(const k of ["LocalDecls","VarDebugInfo","VarDebugInfoContents","Const","ConstValue","Operand","Location",
      "Statement","StatementKind","ConstOperand","TyCtxt","Ty"])same(mir,k,find(s,k));
  same(s,"visit::MutVisitor",find(s,"MutVisitor"));
  same(root,"PassPolicy",find(s,"PassPolicy"));
  const pass=find(s,"crate::MirPass").owner;
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  signature(pass,"pub(super) fn mir_opt_level(&self)->usize");
  signature(mir,"pub fn def_id(&self)->DefId");
  signature(mir,"pub type LocalDecls<'tcx>=IndexSlice<Local,LocalDecl<'tcx>>;");
  signature(find(mir,"BasicBlocks").owner,"pub fn as_mut_preserves_cfg(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>");
  signature(find(mir,"IndexSlice").owner,"pub fn iter_enumerated_mut(&mut self,)->impl DoubleEndedIterator<Item=(I,&mut T)>+ExactSizeIterator");
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn is_indirect(&self)->bool");
  signature(op,"pub fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  signature(op,"pub fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->Ty<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  inputMethod(ctx,op,"impl<'tcx> Rvalue<'tcx>","fn is_safe_to_remove(&self)->bool");
  inputMethod(ctx,op,"impl<'tcx> Statement<'tcx>","fn make_nop(&mut self,drop_debuginfo:bool)");
  signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
  signature(ty.child("sty"),"pub fn is_coroutine(self)->bool");
  signature(tcx,"pub fn is_async_drop_in_place_coroutine(self,def_id:DefId)->bool");
  const queries=ty.parent?.()?.child("queries");
  signature(queries,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  signature(queries,`query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)
    ->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>`);
  signature(ir.parent?.()?.child("binder"),"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(ir.parent?.()?.child("unnormalized"),"pub fn skip_norm_wip(self)->T");
  signature(ir.parent?.()?.child("sty")?.child("consts"),"pub fn try_to_target_usize(self,interner:I)->Option<u64>");
  signature(ty,"pub fn as_query_input<T>(self,value:T)->PseudoCanonicalInput<'tcx,T>");
  signature(find(mir,"rustc_abi::Variants").owner,"pub fn is_zst(&self)->bool");
  signature(find(s,"rustc_span::DUMMY_SP").owner,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  const value=enumChoices(find(s,"ConstValue")).get("ZeroSized");
  need(value&&!value.tuple&&!value.fields,"unit const value");
  signature(find(s,"Const").owner,"Val(ConstValue,Ty<'tcx>),");
  const tags=[...enumChoices(find(s,"StatementKind")).keys()].map(k=>k+":"+JSON.stringify(k));
  const id=ctx.typeImport(s,["rustc_span","def_id","DefId"],true);
  const env=ctx.typeImport(s,["rustc_middle","ty","TypingEnv"],true);
  const {data,forInputs}=mutableViews(ctx),mgr="./@"+pass.id.split("::").at(-1);
  const contract=`export type TypingEnv<T>=Env<T>&{as_query_input(value:Ty<T>):Query<T>};
type Query<T>={typing_env:Env<T>;value:Ty<T>};
type Kind<T>=
    | {tag:ty.Coroutine;Coroutine:[DefId,m.GenericArgs<T>]}
    | {tag:ty.Tuple;Tuple:readonly Ty<T>[]}
    | {tag:ty.Array;Array:[Ty<T>,{try_to_target_usize(tcx:TyCtxt<T>):bigint|null}]}
    | {tag:Exclude<ty,ty.Coroutine|ty.Tuple|ty.Array>};
export type Ty<T>=m.Ty<T>&{kind():Kind<T>;is_coroutine():boolean};
export type TyCtxt<T>=Ctx<T>&{
    type_of(id:DefId):{instantiate_identity():{skip_norm_wip():Ty<T>}};
    layout_of(input:Query<T>):{is_zst():boolean}|null;
    is_async_drop_in_place_coroutine(id:DefId):boolean;
};
export type LocalDecls<T>=readonly {ty:Ty<T>}[];
export type Place<T>=m.Place<T>&{
    ty(locals:LocalDecls<T>,tcx:TyCtxt<T>):{ty:Ty<T>};
    is_indirect():boolean;
};
export const rustc_span={DUMMY_SP:0n as 0n&m.Span};
const zst={tag:"ZeroSized"} as const;
export const ConstValue={ZeroSized:zst as typeof zst&Raw};
export const Const={Val<T>(value:Raw,t:Ty<T>):m.Const<T>{return {tag:"Val",data:[value,t]};}};
export class ConstOperand<T> implements m.ConstOperand<T>{
    readonly span;
    readonly user_ty;
    readonly const_;
    constructor(value:m.ConstOperand<T>){
        this.span=value.span;this.user_ty=value.user_ty;this.const_=value.const_;
    }
}
export const VarDebugInfoContents={
    Place:"Place" as const,
    Const<T>(value:m.ConstOperand<T>){return {kind:"Const" as const,Place:undefined,Const:value};}
};
export type VarDebugInfo<T>=m.VarDebugInfo<T>&{
    value:{kind:"Place";Place:Place<T>}|{kind:"Const";Const:m.ConstOperand<T>};
};
type Constant<T>=Extract<m.Operand<T>,{tag:"Constant"}>;
export type Operand<T>=Constant<T>|(Exclude<m.Operand<T>,Constant<T>>&{ty(locals:LocalDecls<T>,tcx:TyCtxt<T>):Ty<T>});
export const Operand={
    Constant<T>(payload:m.ConstOperand<T>):Constant<T>{return {tag:"Constant",payload};},
    set<T>(dst:m.Operand<T>,src:Constant<T>){dst.tag=src.tag;dst.payload=src.payload;}
};
export const StatementKind={${tags.join(",")}} as const;
type Inputs<V,T>=V extends m.Place<T>?Place<T>:
    V extends m.Operand<T>?V&Operand<T>:
    V extends number|string|symbol|bigint|boolean ? V :
    V extends (...args:never[])=>unknown ? V :
    V extends object?{[K in keyof V]:Inputs<V[K],T>}:V;
type StatementData<T>=Inputs<m.StatementKind<T>,T>&
    ({kind:"Assign";Assign:{lhs:Place<T>;rvalue:m.Rvalue<T>&{is_safe_to_remove():boolean}}}|
    {kind:"StorageLive";StorageDead?:never}|{kind:"StorageDead";StorageLive?:never}|
    {kind:Exclude<m.StatementKind<T>["kind"],"Assign"|"StorageLive"|"StorageDead">});
export type Statement<T>={kind:StatementData<T>}&m.Statement<T>&{make_nop(drop_debuginfo:boolean):void};
export type Block<T>={statements:readonly Statement<T>[];terminator:Inputs<m.Terminator<T>,T>}&m.BasicBlockData<T>;
export interface Body<T>{
    source:{def_id():DefId};
    typing_env(tcx:TyCtxt<T>):TypingEnv<T>;
    local_decls:LocalDecls<T>;
    var_debug_info:{iter():Iterable<VarDebugInfo<T>>};
    basic_blocks:{as_mut_preserves_cfg():{iter_enumerated_mut():Iterable<{bb:m.BasicBlock,data:Block<T>}>}};
}
`;
  ctx.provide(s,"api",`import type * as m from "${data}";
import type {TyCtxt as Ctx} from "${mgr}";
import type {DefId} from "${id}";
import type {TypingEnv as Env} from "${env}";
import type {ConstValue as Raw} from "types/rustc_middle/mir";
export {MutVisitor} from "${forInputs(contract)}";
export {None,Some,debug_assert,type bool,type Option} from "@rc2ts/compat";
export type {Location} from "${data}";
${variantTags(ir,"TyKind","ty")}

${contract}`);
  return ctx.relative(s,"api");
}

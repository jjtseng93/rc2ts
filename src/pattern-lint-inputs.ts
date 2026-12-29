import {InputContracts} from "./input-contracts";
import {definition} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {witness} from "./pattern-witness";
import {same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function lintInputs(ctx:RecordIndex,code:string){
  const s=ctx.scope,env=definition(s,"MatchArm","struct","rustc_pattern_analysis");
  const col=definition(s,"PatternColumn","struct",env.id+"::pat_column");
  const pat=definition(col,"DeconstructedPat","struct",env.id+"::pat");
  const cx=definition(s,"RustcPatCtxt","struct",env.id+"::rustc");
  const diag=definition(s,"Uncovered","struct",env.id+"::diagnostics");
  for(const field of ["NonExhaustiveOmittedPattern","NonExhaustiveOmittedPatternLintOnArm"])definition(s,field,"struct",diag.id);
  definition(s,"RevealedTy","struct",cx.id);
  definition(s,"WitnessPat","type",cx.id);
  definition(s,"Constructor","enum",env.id+"::constructor");
  const lint=binding(s,code),lib=lint.owner;
  const defs=ctx.load(lib);
  need(lib.id==="rustc_lint_defs::builtin"&&lint.name===code&&defs?.includes("export const "+code+" = new Lint("+JSON.stringify(code))&&
       defs.includes('from "rustc_lint_defs/@Lint.statics";'),"declared lint static");
  const builtin=ctx.link(lib);
  same(col,"Constructor",binding(s,"Constructor"));
  same(col,"MatchArm",binding(s,"MatchArm"));
  same(diag,"WitnessPat",binding(s,"WitnessPat"));
  same(diag,"RustcPatCtxt",binding(s,"RustcPatCtxt"));
  const ds=ctx.load(diag),cs=ctx.load(col);
  need(ds&&ds.includes("static new<$p, $tcx extends $p>(span: Span, cx: RustcPatCtxt")&&
    ds.includes("class Uncovered")&&cs?.includes("class PatternColumn<")&&cs.includes("public specialize("),"complete column and diagnostic");
  signature(env,"pub struct MatchArm<'p,Cx:PatCx>{pub pat:&'p DeconstructedPat<Cx>,pub has_guard:bool,pub arm_data:Cx::ArmData,}");
  signature(pat,"pub fn data(&self)->&Cx::PatData{");
  signature(cx,"pub type WitnessPat<'p,'tcx> = crate::pat::WitnessPat<RustcPatCtxt<'p,'tcx>>;");
  signature(cx,"pub struct RustcPatCtxt<'p,'tcx:'p>{pub tcx:TyCtxt<'tcx>,");
  signature(cx,"pub match_lint_level:HirId,pub whole_match_span:Option<Span>,pub scrut_span:Span,");
  signature(cx,"pub fn is_foreign_non_exhaustive_enum(&self,ty:RevealedTy<'tcx>)->bool{");
  signature(cx,"pub fn print_witness_pat(&self,pat:&WitnessPat<'p,'tcx>)->String{");
  signature(cx,"pub fn inner(self)->Ty<'tcx>{");
  signature(cx,`impl<'p,'tcx:'p> PatCx for RustcPatCtxt<'p,'tcx>{
    type Ty=RevealedTy<'tcx>;type Error=ErrorGuaranteed;type VariantIdx=VariantIdx;
    type StrLit=ty::Value<'tcx>;type ArmData=HirId;type PatData=&'p Pat<'tcx>;`);
  same(cx,"ErrorGuaranteed",binding(s,"ErrorGuaranteed"));
  const tcx=definition(cx,"TyCtxt","struct","rustc_middle::ty::context");
  const specs=tcx.find(["crate","lint","StableLevelSpec"])?.owner;
  signature(specs,"pub fn lint_level_spec_at_node(self,lint:&'static Lint,id:HirId)->StableLevelSpec{");
  signature(specs,"pub fn level(self)->Level{");
  signature(specs,"pub fn is_allow(self)->bool{");
  signature(specs,"pub fn span(self)->Span{");
  signature(tcx,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a> Diagnostic<'a>,){");
  signature(tcx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(s.find(["rustc_lint_defs","Level"])?.owner,"pub fn as_str(self)->&'static str{");
  signature(s.find(["ErrorGuaranteed"])?.owner,"pub fn shrink_to_lo(self)->Span{");
  const h=binding(cx,"HirId"),e=binding(s,"ErrorGuaranteed");
  need(h.owner.id==="rustc_hir_id"&&e.owner.id==="rustc_span","lint id and error inputs");
  const inputs=new InputContracts(ctx);
  inputs.requirements(h,[]);
  inputs.requirements(e,[]);
  inputs.publish();
  const hir="type:"+h.owner.id+"::HirId::@input",error="type:"+e.owner.id+"::ErrorGuaranteed::@input";
  const ty="rustc_middle::ty::Ty",span="rustc_span::Span";
  need(ds.includes('import type { Ty } from "'+ty+'"')&&ds.includes('import type { Span } from "'+span+'"'),"diagnostic type imports");
  witness(ctx,env,pat);
  ctx.provide(s,"api",`import type {RustcPatCtxt as Input} from "./@diagnostics";
import type {Ty} from "${ty}";
import type {Span} from "${span}";
import type {WitnessPat as W} from "./pat.witness";
import type {Constructor as Ctor,Types} from "./pat.api";
import type {Constructor,DeconstructedPat,ConstructorSet,MatchArm as Arm,PatCx,SplitConstructorSet} from "./pat.wild";
import type {NonExhaustiveOmittedPattern,NonExhaustiveOmittedPatternLintOnArm} from "./diagnostics";
import {type Result} from "@rc2ts/compat";
import {Lint,Level} from "rustc_lint_defs/@Lint.statics";

export {type NonExhaustiveOmittedPattern,type NonExhaustiveOmittedPatternLintOnArm,Uncovered} from "./diagnostics";
export {PatternColumn} from "./pat_column";
export {Tag as Constructor} from "./pat.wild";
export {Ok as OkUnit,Err,type Result,Vec} from "@rc2ts/compat";
export {impl} from "./pat.witness";
export const rustc_lint_defs={Level};
import type {HirId} from "${hir}";
import type {ErrorGuaranteed} from "${error}";
export type {HirId,ErrorGuaranteed};
export type MatchArm<Cx extends PatCx<Cx>>=Arm<Cx>&{pat:{data():{span:Span}}};
export type WitnessPat<P,T extends P>=W<RustcPatCtxt<P,T>>;
export interface RevealedTy<T>{
  inner():Ty<T>;
  clone():this;
}
interface Spec{
  is_allow():boolean;
  level():{tag:Level;as_str():string};
  src:{span():Span};
}
interface TypeContext<T>{
  lint_level_spec_at_node(lint:Lint,id:HirId):Spec;
  emit_node_span_lint(lint:Lint,id:HirId,span:Span,diag:NonExhaustiveOmittedPattern<T>):void;
  dcx():{emit_warn(w:NonExhaustiveOmittedPatternLintOnArm):void};
}
export interface RustcPatCtxt<P,T extends P> extends Input<P,T>{
  readonly P:P; readonly T:T;
  readonly Ty:RevealedTy<T>;readonly Error:ErrorGuaranteed;readonly ArmData:HirId;
  readonly tcx:TypeContext<T>;readonly match_lint_level:HirId;readonly scrut_span:Span;
  readonly whole_match_span:{shrink_to_lo():Span}|null;
  is_foreign_non_exhaustive_enum(ty:RevealedTy<T>):boolean;
  ctors_for_ty(ty:RevealedTy<T>):Result<ConstructorSet<this>,ErrorGuaranteed>&{is_ok_and(f:(ctors:{all_empty():boolean})=>boolean):boolean};
  ctor_sub_tys(ctor:Ctor<this>,ty:RevealedTy<T>):Types<{ty:RevealedTy<T>;skip:{_0:boolean}}>;
  report_mixed_deref_pat_ctors(a:DeconstructedPat<this>,b:DeconstructedPat<this>):ErrorGuaranteed;
}
export function checked<Cx extends PatCx<Cx>>(set:SplitConstructorSet<Cx>):asserts set is {present:readonly (Constructor<Cx>&Ctor<Cx>)[];missing:readonly (Constructor<Cx>&Ctor<Cx>)[]}&SplitConstructorSet<Cx>{
  for(const ctor of set.present)if(!hasClone(ctor))throw Error("missing clone");
  for(const ctor of set.missing)if(!hasClone(ctor))throw Error("missing clone");
}
export {${code}} from "${builtin}";
function hasClone(v:{tag:number;clone?:()=>object}){return typeof v.clone==="function"}
export {Ok,replace} from "@rc2ts/collections/columns";
export {instrument_ret} from "@rc2ts/host";
`);
  return ctx.relative(s,"api");
}

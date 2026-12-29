import {definition} from "./expansion-bridge";
import {traceOperation} from "./flow-bindings";
import {signature} from "./lint-handler";
import {find,same,inputMethod} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {sharedMir} from "./patch-env";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// The layout query's Err payload is not inspected. Its null representation
// is distinct from a successful uninhabited layout (Variants::Empty).
export function switchInputs(ctx:RecordIndex,d:Directives,labels:string[],allowed:string){
  const s=ctx.scope,patch=find(s,"MirPatch").owner,root=s.parent?.();
  const names=new Set(["rustc_abi::Variants","rustc_data_structures::fx::FxHashSet",
    ...["BasicBlockData","Body","Local","Operand","Rvalue","StatementKind","TerminatorKind"].map(k=>"rustc_middle::mir::"+k),
    "rustc_middle::ty::layout::TyAndLayout","rustc_middle::ty::Ty","rustc_middle::ty::TyCtxt",
    "rustc_span::bug","tracing::trace","crate::PassPolicy",patch.id.replace(/^[^:]+/,"crate")+"::MirPatch"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&!u.glob&&names.delete(path)&&u.local===u.path.at(-1),"switch import "+path);
  }
  need(!names.size&&!d.modules.length&&["Some","None","Option","Ok","Vec"].every(k=>s.prelude(k)),"switch prelude");
  traceOperation(s,"trace",[labels[0],",","body",".","source"]);
  traceOperation(s,"trace",[labels[1],",","bb"]);
  traceOperation(s,"trace",[labels[2],",",allowed]);
  const set=s.find(["FxHashSet"]);
  need(set?.owner.registry?.startsWith("rustc-hash-")||set?.external==="rustc_hash::FxHashSet","set binding");
  const macros=s.macro(["bug"])?.owner;
  need(macros?.id==="rustc_span::macros","bug macro");
  signature(macros,'pub macro bug { () => (bug!("impossible case reached"))');
  need(root&&patch.parent?.()===root&&ctx.load(patch)?.includes("export class MirPatch<"),"missing patch queue");
  const pass=find(s,"crate::MirPass").owner;
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  signature(pass,"pub(super) fn mir_opt_level(&self)->usize");
  const mir=definition(s,"Body","struct","rustc_middle::mir"),ty=find(s,"Ty").owner;
  for(const key of ["BasicBlockData","Body","Local","Operand","Rvalue","StatementKind","TerminatorKind"])same(s,key,find(patch,key));
  same(mir,"TyCtxt",find(s,"TyCtxt"));
  same(mir,"Ty",find(s,"Ty"));
  const abi=find(s,"Variants").owner;
  signature(abi,`pub enum Variants<FieldIdx:Idx,VariantIdx:Idx>{
    Empty,Single{index:VariantIdx,},Multiple{tag:Scalar,tag_encoding:TagEncoding<VariantIdx>,
    tag_field:FieldIdx,variants:IndexVec<VariantIdx,VariantLayout<FieldIdx>>,},}`);
  signature(abi,"pub fn is_uninhabited(&self)->bool");
  signature(ty.child("layout"),"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
  signature(ty,"pub fn as_query_input<T>(self,value:T)->PseudoCanonicalInput<'tcx,T>");
  signature(ty.parent?.()?.child("queries"),`query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)
    ->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>`);
  const sty=ty.child("sty"),op=mir.child("statement"),term=mir.child("terminator");
  need(sty&&op&&term,"type and MIR operations");
  signature(sty,"pub fn is_enum(self)->bool");
  signature(sty,"pub fn discriminant_for_variant(self,tcx:TyCtxt<'tcx>,variant_index:VariantIdx,)->Option<Discr<'tcx>>");
  signature(sty,"pub fn variant_range(self,tcx:TyCtxt<'tcx>)->Option<Range<VariantIdx>>");
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn as_local(&self)->Option<Local>");
  signature(op,"pub fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  for(const method of ["fn otherwise(&self)->BasicBlock","fn iter(&self)->SwitchTargetsIter<'_>",
    "fn add_target(&mut self,value:u128,bb:BasicBlock)","fn all_targets_mut(&mut self)->&mut [BasicBlock]"]){
    inputMethod(ctx,term,"impl SwitchTargets",method);
  }
  signature(term,"impl<'a> Iterator for SwitchTargetsIter<'a>{type Item=(u128,BasicBlock);");
  const data=sharedMir({...ctx,scope:patch});
  ctx.typeImport(s,["rustc_middle","ty","TyCtxt"],true);
  ctx.typeImport(s,["rustc_middle","ty","TypingEnv"],true);
  const source=ctx.typeImport(s,["rustc_middle","mir","MirSource"],true);
  const variant=ctx.typeImport(s,["rustc_abi","VariantIdx"],true);
  const mgr="./@"+pass.id.split("::").at(-1);
  ctx.provide(s,"api",`import type * as m from "${data}";
import type * as p from "${ctx.relative(patch,"inputs")}";
import type * as ty from "types/rustc_middle/ty";
import type {MirSource} from "${source}";
import type {VariantIdx} from "${variant}";
export {type Option,bug} from "@rc2ts/compat";
export type Local=m.Local;
export const StatementKind={Assign:"Assign"} as const;
export const Rvalue={Discriminant:"Discriminant"} as const;
export const Operand={Move:"Move"} as const;
export const TerminatorKind={SwitchInt:"SwitchInt",switch_int<T>(targets:Targets,discr:Operand<T>){return {tag:"SwitchInt" as const,data:undefined,target:undefined,loop_hint_attrs:undefined,discr,targets,cond:undefined,expected:undefined,msg:undefined,unwind:undefined,place:undefined,replace:undefined,drop:undefined,operands:undefined,func:undefined};}} as const;
export const Variants={Empty:"Empty",Single:"Single",Multiple:"Multiple"} as const;
export type FxHashSet<T>=Set<T>;
export const FxHashSet=Set;
type Place<T>=m.Place<T>&{
    as_local():Local|null;
    ty(body:Body<T>,tcx:TyCtxt<T>):{ty:Ty<T>};
};
type Operand<T>=(Exclude<m.Operand<T>,{tag:"Move"}>|{tag:"Move";payload:Place<T>})&{clone():Operand<T>};
type Rvalue<T>=Exclude<m.Rvalue<T>,{kind:"Discriminant"}>|{kind:"Discriminant";Discriminant:Place<T>};
export type StatementKind<T>=Exclude<m.StatementKind<T>,{kind:"Assign"}>|
    {kind:"Assign";Assign:{lhs:Place<T>;rvalue:Rvalue<T>}};
export type Targets=Extract<m.TerminatorKind<unknown>,{tag:"SwitchInt"}>["targets"]&{
    clone():Targets;
    iter():Iterable<{val:bigint,bb:p.BasicBlock}>&{readonly length:number};
    all_values():{at(i:number):bigint};
    otherwise():p.BasicBlock;
    add_target(value:bigint,bb:p.BasicBlock):void;
    all_targets_mut():{set(i:number,b:p.BasicBlock):void;join(separator:string):string};
};
export type TerminatorKind<T>=Exclude<m.TerminatorKind<T>,{tag:"SwitchInt"}>|
    {tag:"SwitchInt";discr:Operand<T>;targets:Targets};
export interface BasicBlockData<T> extends p.BasicBlockData<T>{
    statements:(p.Statement<T>&{kind:StatementKind<T>})[];
    terminator:{kind:TerminatorKind<T>;source_info:m.SourceInfo};
    is_empty_unreachable():boolean;
}
export type Ty<T>=ty.Ty<T>&{
    is_enum():boolean;
    discriminant_for_variant(tcx:TyCtxt<T>,variant:VariantIdx):{val:bigint}|null;
    variant_range(tcx:TyCtxt<T>):Iterable<VariantIdx>|null;
};
export type TyAndLayout<T>={variants:
    | {tag:"Empty"}|{tag:"Single",index:VariantIdx}
    | {tag:"Multiple",variants:{iter_enumerated():Iterable<{idx:VariantIdx;layout:{is_uninhabited():boolean}}>}}
};
interface Query<T>{typing_env:ty.TypingEnv<T>;value:Ty<T>}
export type TyCtxt<T>=import("${mgr}").TyCtxt<T>&{layout_of(input:Query<T>):TyAndLayout<T>|null};
export interface Body<T> extends p.Body<T>{
    source:MirSource<T>;
    typing_env(tcx:TyCtxt<T>):ty.TypingEnv<T>&{as_query_input(value:Ty<T>):Query<T>};
    basic_blocks:Omit<p.Body<T>["basic_blocks"],"iter_enumerated"|"at">&{
        iter_enumerated():Iterable<{bb:p.BasicBlock,block:BasicBlockData<T>}>;
        at(bb:p.BasicBlock):BasicBlockData<T>;
    };
}
`);
  return {api:ctx.relative(s,"api"),path:ctx.relative(patch)};
}

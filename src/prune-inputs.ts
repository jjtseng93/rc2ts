import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {packedTargets} from "./packed-targets";
import {sharedMir} from "./patch-env";
import {find,same,inputMethod} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {unsignedScalar} from "./temp-projections";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {scalarIntervals} from "./wrapping-intervals";

export function pruneInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,root=s.parent?.(),patch=find(s,"MirPatch").owner;
  const names=new Set(["rustc_abi::Size","rustc_data_structures::fx::FxHashSet","rustc_middle::mir::interpret::Scalar",
    "rustc_middle::mir","rustc_middle::ty","rustc_middle::ty::TyCtxt","rustc_span::bug","crate::PassPolicy",
    patch.id.replace(/^[^:]+/,"crate")+"::MirPatch"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&names.delete(path)&&(u.glob?path==="rustc_middle::mir":u.local===u.path.at(-1)),"switch input "+path);
  }
  need(!names.size&&!d.modules.length&&s.prelude("Box")&&s.prelude("None"),"switch prelude");
  need(root&&root===patch.parent?.()&&ctx.load(patch)?.includes("export class MirPatch<"),"MIR patch");
  const set=s.find(["FxHashSet"]);
  need(set?.owner.registry?.startsWith("rustc-hash-")||set?.external==="rustc_hash::FxHashSet","set binding");
  const pass=find(s,"crate::MirPass").owner;
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  signature(pass,"pub(super) fn mir_opt_level(&self)->usize");
  const mir=definition(s,"Body","struct","rustc_middle::mir"),co=find(mir,"Const").owner;
  for(const k of ["BasicBlock","Body","TerminatorKind","ConstOperand","Operand","NonDivergingIntrinsic","StatementKind","Rvalue","BinOp","SwitchTargets","Const"])same(s,k,find(mir,k));
  same(s,"Scalar",find(co,"Scalar"));
  signature(find(mir,"Ty").owner.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
  signature(find(mir,"BinOp").owner,`pub enum BinOp {
    Add,AddUnchecked,AddWithOverflow,Sub,SubUnchecked,SubWithOverflow,Mul,MulUnchecked,MulWithOverflow,
    Div,Rem,BitXor,BitAnd,BitOr,Shl,ShlUnchecked,Shr,ShrUnchecked,Eq,Lt,Le,Ne,Ge,Gt,Cmp,Offset,
  }`);
  same(mir,"TyCtxt",find(s,"TyCtxt"));
  const st=mir.child("statement"),term=mir.child("terminator"),trav=mir.child("traversal");
  need(st&&term&&trav&&find(s,"traversal::postorder").owner===trav&&ctx.load(trav)?.includes("export function postorder<"),"postorder input");
  signature(trav,"pub fn postorder<'a,'tcx>(body:&'a Body<'tcx>,)->impl Iterator<Item=(BasicBlock,&'a BasicBlockData<'tcx>)>+ExactSizeIterator+DoubleEndedIterator{reverse_postorder(body).rev()}");
  signature(term,"pub fn goto(target:BasicBlock)->TerminatorKind<'tcx>{TerminatorKind::Goto{target,loop_hint_attrs:ThinVec::new()}}");
  signature(st,"fn from(local:Local)->Self{Place{local,projection:List::empty()}}");
  signature(st,"pub fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->Ty<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  inputMethod(ctx,st,"impl<'tcx> Operand<'tcx>","fn to_copy(&self)->Self");
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn terminator_loc(&self,bb:BasicBlock)->Location");
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn basic_blocks_mut(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>");
  signature(co,"pub fn from_scalar(_tcx:TyCtxt<'tcx>,s:Scalar,ty:Ty<'tcx>)->Self{let val=ConstValue::Scalar(s);Self::Val(val,ty)}");
  for(const k of ["UintTy","IntTy"]){
    const b=find(s,"ty::"+k);
    inputMethod(ctx,b.owner,"impl "+k,"fn normalize(&self,target_width:u16)->Self");
    inputMethod(ctx,b.owner,"impl "+k,"fn bit_width(&self)->Option<u64>");
  }
  const data=sharedMir({...ctx,scope:patch});
  const table=packedTargets(ctx,mir);
  const {scalarPath}=unsignedScalar(ctx,co);
  scalarIntervals(ctx);
  const patchPath=ctx.relative(patch);
  const order=ctx.link(trav);
  ctx.provide(s,"api",`import type * as m from "${data}";
import * as p from "${patchPath}.inputs";
import type * as t from "${order}/@imports";
import type {BinOp as Input} from "types/rustc_middle/mir/syntax";
import type {ConstValue} from "types/rustc_middle/mir";
import {BinOp as Op} from "@rc2ts/mir";
import {SwitchTargets} from "${table}";
import {Size} from "@/rustc_abi/scalars";
import {Scalar} from "${scalarPath}";
export {type bool,Box,None,bug} from "@rc2ts/compat";
export * as traversal from "${order}";
export {SwitchTargets,Size,Scalar};
export type BasicBlock=p.BasicBlock;
export const FxHashSet=Set;
export function width(size:Size){
    return {bits:()=>Number(size.bits()),bytes:()=>Number(size.bytes()),truncate:(v:bigint)=>size.truncate(v)};
}
interface Integer {
    normalize(pointer_width:number):Integer;
    bit_width():{unwrap():bigint};
}
export type Ty<T>=p.Ty<T>&{kind():{tag:"Uint";uint:Integer}|{tag:"Int";int:Integer}|{tag:"Char"}|{tag:"Bool"}|{tag:"Other";debug():string}};
export type TyCtxt<T>=import("./@pass_manager").TyCtxt<T>&{sess:{target:{pointer_width:number}};types:{bool:p.Ty<T>}};
export type Operand<T>=m.Operand<T>&{
    ty(body:Body<T>,tcx:TyCtxt<T>):Ty<T>;
    clone():Operand<T>;
    to_copy():m.Operand<T>;
};
export type TerminatorKind<T>=Exclude<p.TerminatorKind<T>,{tag:"SwitchInt"}>|{tag:"SwitchInt";discr:Operand<T>;targets:SwitchTargets};
export const TerminatorKind={
    Unreachable:p.TerminatorKind.Unreachable,
    goto(target:BasicBlock){return p.TerminatorKind.Goto(target,[]);},
    SwitchInt<T>(fields:{discr:Operand<T>;targets:SwitchTargets}){
        return {tag:"SwitchInt" as const,data:undefined,target:undefined,loop_hint_attrs:undefined,cond:undefined,expected:undefined,msg:undefined,unwind:undefined,place:undefined,replace:undefined,drop:undefined,operands:undefined,func:undefined,discr:fields.discr,targets:fields.targets};
    },
};
export interface Block<T> extends p.BasicBlockData<T>{
    terminator:{kind:TerminatorKind<T>;source_info:p.SourceInfo;successors():t.Successors};
    mono_successors(tcx:t.TyCtxt<T>,instance:t.Instance<T>):t.Successors;
}
export interface Body<T> extends p.Body<T> {
    at(bb:BasicBlock):Block<T>;
    basic_blocks:Omit<p.Body<T>["basic_blocks"],"at">&{
        reverse_postorder():import("@rc2ts/collections").SliceView<BasicBlock>;
        at(bb:BasicBlock):Block<T>;
    };
    basic_blocks_mut():p.BasicBlockData<T>[];
    terminator_loc(bb:BasicBlock):p.Location;
}
export interface ScalarValue extends ConstValue {}
export class ScalarValue{
    readonly tag="Scalar";
    constructor(readonly data:ReturnType<typeof Scalar.from_uint>){}
}
export const Const={
    from_scalar<T>(_tcx:TyCtxt<T>,s:ReturnType<typeof Scalar.from_uint>,ty:Ty<T>):m.Const<T>{
        return {tag:"Val",data:[new ScalarValue(s),ty]};
    }
};
export const Place={from<T>(local:p.Local):p.Place<T>{return {local,projection:[]};}};
export class Value<K extends string,P>{constructor(readonly tag:K,readonly payload:P){}}
export const Operand={
    Constant<T>(payload:m.ConstOperand<T>):m.Operand<T>{return {tag:"Constant",payload};},
    Move<T>(payload:p.Place<T>):m.Operand<T>{return new Value("Move",payload);},
};
export type BinOp=Op.Eq|Op.Ne;
export const BinOp=Op;
export const Rvalue={
    BinaryOp<T>(op:BinOp,args:[m.Operand<T>,m.Operand<T>]):m.Rvalue<T>{
        // The mutable visitor brands BinOp as an opaque Rust handle.
        // Its numeric representation is the shared, verified MIR enum.
        const BinaryOp:[Input,typeof args]=[op as BinOp&Input,args];
        const result={kind:"BinaryOp" as const,BinaryOp,Use:undefined,Discriminant:undefined,CopyForDeref:undefined};
        return result;
    }
};
export class Assume<P>{readonly tag="Assume";constructor(readonly payload:P){}}
export const NonDivergingIntrinsic={
    Assume<T>(payload:m.Operand<T>):m.NonDivergingIntrinsic<T>{return new Assume(payload);}
};
export const StatementKind={
    Intrinsic<T>(Intrinsic:m.NonDivergingIntrinsic<T>):m.StatementKind<T>{const x={kind:"Intrinsic" as const,Intrinsic,Assign:undefined,StorageLive:undefined,StorageDead:undefined};return x;}
};
`);
  return {api:ctx.relative(s,"api"),patchPath};
}

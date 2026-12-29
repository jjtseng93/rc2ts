import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {find,inputMethod,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {temporaryTypes} from "./temp-projections";
import {need} from "./traversal-model";

export function temporaryInputs(ctx:RecordIndex){
  const s=ctx.scope;
  const b=definition(s,"Builder","struct","rustc_mir_build::builder");
  const mir=definition(s,"LocalDecl","struct","rustc_middle::mir");
  const syntax=definition(s,"Place","struct","rustc_middle::mir::syntax");
  definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"Span","struct","rustc_span::span_encoding");
  const infer=definition(s,"InferCtxtExt","trait","rustc_trait_selection::infer");
  same(infer,"ty::ParamEnv",find(b,"ty::ParamEnv"));
  signature(infer,"fn type_is_copy_modulo_regions(&self,param_env:ty::ParamEnv<'tcx>,ty:Ty<'tcx>)->bool{");
  for(const name of ["LocalDecl","SourceInfo","BasicBlock","Const","ConstOperand","Operand","Place"])same(s,name,find(mir,name));
  same(mir,"Ty",find(s,"Ty"));
  same(mir,"Span",find(s,"Span"));
  need(s.prelude("Box")&&s.prelude("None"),"temporary prelude");
  signature(b,"local_decls:IndexVec<Local,LocalDecl<'tcx>>,");
  signature(b,"cfg:CFG<'tcx>,");
  signature(b,"fn typing_env(&self)->ty::TypingEnv<'tcx>{self.infcx.typing_env(self.param_env)}");
  const cfg=b.child("cfg");
  need(cfg,"CFG implementation");
  signature(cfg,"pub(crate) fn push_assign_constant(&mut self,block:BasicBlock,source_info:SourceInfo,temp:Place<'tcx>,constant:ConstOperand<'tcx>,)");
  need(ctx.load(cfg)?.includes("export class CFG<"),"translated CFG");
  signature(syntax,"Copy(Place<'tcx>),");
  signature(syntax,"Move(Place<'tcx>),");
  signature(syntax,"Constant(Box<ConstOperand<'tcx>>),");
  const stmt=mir.child("statement");
  need(stmt,"Place implementation");
  signature(stmt,"fn from(local:Local)->Self{Place{local,projection:List::empty()}}");
  inputMethod(ctx,stmt,"impl<'tcx> Place<'tcx>","fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  signature(stmt,"Place::ty_from(self.local,self.projection,local_decls,tcx)");
  signature(stmt,"PlaceTy::from_ty(local_decls.local_decls()[local].ty).multi_projection_ty(tcx,projection)");
  signature(stmt,"elems.iter().fold(self,|place_ty,&elem|place_ty.projection_ty(tcx,elem))");
  const p=temporaryTypes(ctx,mir);
  // A newly allocated temp has no projections. All other receivers
  // supply their own type computation, including field projections.
  ctx.provide(s,"api",`import {TempLocals as IndexVec,LocalPlace,type Place as Input,type ConstOperand,type SourceInfo} from "@rc2ts/mir";
import {LocalDecl} from "${p.mirPath}";
import type {TyCtxt,Ty} from "${p.cfg}";
import type {ParamEnv,TypingEnv} from "${p.tyPath}";
import {CFG} from "${ctx.link(cfg)}";
export {IndexVec,CFG,LocalDecl,type TyCtxt,type Ty,type SourceInfo,type TypingEnv,type ParamEnv};
export {TempOperand as Operand} from "@rc2ts/mir";
export {Box,None,type u64} from "@rc2ts/compat";
import {Const as Values} from "${p.coPath}";
export const Const=Values;
export type Const<T>=ConstOperand<T>["const_"];
export type BasicBlock=number;
export type Span=SourceInfo["span"];
type Decls<T>=IndexVec<number,LocalDecl<T>>;
export interface Place<T> extends Input<T>{
  ty(decls:Decls<T>,tcx:TyCtxt<T>):{ty:Ty<T>}
}
export const Place=class Local<T> extends LocalPlace<T>{
  static from<T>(local:number):Local<T>{return new Local<T>(local,[]);}
  ty(decls:Decls<T>,tcx:TyCtxt<T>){
    if(this.projection.length)throw TypeError("expected an empty local projection");
    return {ty:decls.get(this.local).ty};
  }
}
export interface InferCtxtExt<T>{
  type_is_copy_modulo_regions(env:ParamEnv<T>,ty:Ty<T>):boolean;
  typing_env(env:ParamEnv<T>):TypingEnv<T>;
}
export class Frame<T>{
  constructor(readonly tcx:TyCtxt<T>,readonly infcx:InferCtxtExt<T>,readonly param_env:ParamEnv<T>,
              readonly cfg:CFG<T>,readonly local_decls:Decls<T>){}
  typing_env(){return this.infcx.typing_env(this.param_env);}
}
`);
  return ctx.relative(s,"api");
}

import type {RecordIndex} from "./record-index";
import {find,same,inputMethod} from "./query-contract";
import {signature} from "./lint-handler";
import {publishWalkBody} from "./walk-collect";
import {publishPlaces} from "./pointer-inputs";
import {readVisitor} from "./item-collector-inputs";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function genKillInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const names=new Set(["rustc_index::bit_set::DenseBitSet","rustc_middle::mir","crate::Analysis","crate::Backward","crate::GenKill",
    ...["CallReturnPlaces","Local","Location","Place","StatementKind"].map(k=>"rustc_middle::mir::"+k),
    ...["MutatingUseContext","NonMutatingUseContext","PlaceContext","Visitor"].map(k=>"rustc_middle::mir::visit::"+k)]);
  for(const u of d.uses){
    need(!u.vis&&!u.extern&&!u.glob&&names.delete(u.path.join("::"))&&u.local===u.path.at(-1),"unexpected dataflow import "+u.path);
  }
  need(!names.size&&!d.modules.length&&["Option","Some","None","unreachable"].every(k=>s.prelude(k)),"dataflow imports");
  const mir=find(s,"Place").owner.parent?.(),framework=find(s,"Analysis").owner;
  need(mir?.id==="rustc_middle::mir"&&framework.id==="rustc_mir_dataflow::framework","dataflow roots");
  for(const k of ["CallReturnPlaces","Local","Location","Place","StatementKind"])same(mir,k,find(s,k));
  for(const k of ["MutatingUseContext","NonMutatingUseContext","PlaceContext"])same(find(s,"Visitor").owner,k,find(s,k));
  for(const k of ["Backward","GenKill"])same(framework,k,find(s,k));
  same(framework,"DenseBitSet",find(s,"DenseBitSet"));
  signature(framework,"pub trait Analysis<'tcx>{");
  signature(framework,"fn bottom_value(&self,body:&mir::Body<'tcx>)->Self::Domain;");
  signature(framework,"fn initialize_start_block(&self,body:&mir::Body<'tcx>,state:&mut Self::Domain);");
  signature(framework,"fn apply_primary_statement_effect(&self,state:&mut Self::Domain,statement:&mir::Statement<'tcx>,location:Location,);");
  signature(framework,"fn apply_primary_terminator_effect(&self,_state:&mut Self::Domain,_terminator:&mir::Terminator<'tcx>,_location:Location,)");
  signature(framework,"fn apply_call_return_effect(&self,_state:&mut Self::Domain,_block:BasicBlock,_return_places:CallReturnPlaces<'_,'tcx>,)");
  signature(framework,`impl<T:Idx> GenKill<T> for DenseBitSet<T>{
    fn gen_(&mut self,elem:T){self.insert(elem);}
    fn kill(&mut self,elem:T){self.remove(elem);}
  }`);
  const op=mir.child("statement");
  need(op,"MIR operations");
  inputMethod(ctx,op,"impl<'tcx> Rvalue<'tcx>","fn is_safe_to_remove(&self)->bool");
  inputMethod(ctx,op,"impl<'tcx> StatementKind<'tcx>","fn as_debuginfo(&self)->Option<StmtDebugInfo<'tcx>>");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn is_indirect(&self)->bool");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn as_local(&self)->Option<Local>");
  const term=find(s,"CallReturnPlaces").owner;
  signature(term,"pub enum CallReturnPlaces<'a,'tcx>{Call(Place<'tcx>),Yield(Place<'tcx>),InlineAsm(&'a[InlineAsmOperand<'tcx>]),}");
  inputMethod(ctx,term,"impl<'tcx> CallReturnPlaces<'_,'tcx>","fn for_each(&self,mut f:impl FnMut(Place<'tcx>))");
  const walk=publishWalkBody(readVisitor(ctx,["visit_statement","visit_place","visit_local","visit_terminator","visit_projection"]));
  const place=publishPlaces(ctx,mir,walk.spec);
  const block=ctx.typeImport(s,["rustc_middle","mir","BasicBlock"],true);
  const direction=find(s,"Backward").owner;
  need(ctx.load(direction)?.includes("export const Backward = new Direction("),"missing backward direction");
  const contract=`export type Place<T>=m.Place<T>&{is_indirect():boolean};
type Address<T>=Place<T>&{as_local():Local|null};
type Inputs<V,T>=V extends m.Place<T>?Address<T>:
    V extends m.ConstOperand<T>|m.Ty<T>?V:
    V extends number|string|symbol|bigint|boolean?V:
    V extends (...args:never[])=>unknown?V:
    V extends object?{[K in keyof V]:Inputs<V[K],T>}:V;
type Assignment<T>={kind:"Assign";Assign:{lhs:Address<T>;rvalue:m.Rvalue<T>&{is_safe_to_remove():boolean}};as_debuginfo():m.StmtDebugInfo<T>|null};
export type StatementKind<T>=Inputs<m.StatementKind<T>,T>&
    (Assignment<T>|{kind:Exclude<m.StatementKind<T>["kind"],"Assign">});
export namespace mir{
    export type BasicBlock=Block;
    export type Body<T>=Pick<m.Body<T>,"local_decls">;
    export type Statement<T>={kind:StatementKind<T>}&m.Statement<T>;
    export type Terminator<T>=Inputs<m.Terminator<T>,T>&m.Terminator<T>;
}
export type CallReturnPlaces<T>={tag:"Yield";Yield:Address<T>}|
    ({tag:"Call";Call:Address<T>}|{tag:"InlineAsm";InlineAsm:readonly Inputs<m.InlineAsmOperand<T>,T>[]})&
    {for_each(f:(place:Address<T>)=>void):void};
interface Transfers<T>{
    visit_statement(statement:mir.Statement<T>,location:m.Location):void;
    visit_terminator(terminator:mir.Terminator<T>,location:m.Location):void;
    visit_place(place:Place<T>,context:PlaceContext,location:m.Location):void;
    visit_local(local:Local,context:PlaceContext,location:m.Location):void;
    visit_operand(operand:Inputs<m.Operand<T>,T>,location:m.Location):void;
    visit_projection(place:m.PlaceRef<T>,context:PlaceContext,location:m.Location):void;
}
export const Visitor:{new<T>():Transfers<T>}=Base;
export interface GenKill<I>{
    gen_(elem:I):void;
    kill(elem:I):void;
}
export interface Analysis<T>{
    readonly Direction:typeof Backward;
    readonly NAME:string;
    bottom_value(body:mir.Body<T>):DenseBitSet<Local>;
    initialize_start_block(body:mir.Body<T>,state:DenseBitSet<Local>):void;
    apply_primary_statement_effect(state:DenseBitSet<Local>,statement:mir.Statement<T>,location:m.Location):void;
    apply_primary_terminator_effect(state:DenseBitSet<Local>,terminator:mir.Terminator<T>,location:m.Location):void;
    apply_call_return_effect(state:DenseBitSet<Local>,block:mir.BasicBlock,places:CallReturnPlaces<T>):void;
}
`;
  ctx.provide(s,"api",`import type * as m from "${walk.spec}";
import type {Local} from "${walk.spec}";
import type {BasicBlock as Block} from "${block}";
import {Place as LocalPlace} from "${place}";
import {DenseBitSet} from "@rc2ts/collections";
import {Backward} from "${ctx.link(direction)}";
export {Backward};
export const Place=LocalPlace;
export {DenseBitSet,type Local};
export type Domain=DenseBitSet<Local>;
export {Location} from "${walk.spec}";
import {Visitor as Base,PlaceContext} from "${walk.forInputs(contract)}";
export {PlaceContext};
export {MutatingUseContext,NonMutatingUseContext,as_ref} from "${walk.forInputs(contract)}";
export {unreachable} from "@rc2ts/compat";
${contract}`);
  return ctx.relative(s,"api");
}

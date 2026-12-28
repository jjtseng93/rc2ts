// A specialization of the debug check on early-bound collections of
// (OutlivesClause<GenericArg>, Span). The traversed types are the argument,
// a region and a span. Verify the two field types which cannot carry the
// rigid alias bit before reducing the tuple check to the argument.
import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {arms} from "./query-patterns";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function checkedFields(owner:RecordScope,middle:RecordScope){
  const traversal=middle.child("structural_impls")?.source().tokens;
  need(traversal?.some((k,i)=>{
    if(k!=="TrivialTypeTraversalImpls"||traversal[i+1]!=="!"||traversal[i+2]!=="{")return false;
    const end=groupEnd(traversal,i+2);
    return parts(traversal.slice(i+3,end-1)).some(t=>shape(t,"rustc_span::Span"));
  }),"span traversal");
  signature(middle.parent?.()?.child("macros"),`impl<'tcx>$crate::ty::TypeVisitable<$crate::ty::TyCtxt<'tcx>> for $ty{
    #[inline]fn visit_with<F:$crate::ty::TypeVisitor<$crate::ty::TyCtxt<'tcx>>>(&self,_:&mut F)->F::Result{
    <F::Result as ::rustc_middle::ty::VisitorResult>::output()}}`);
  const root=owner.parent?.(),visit=root?.child("visit"),flag=root?.child("flags");
  signature(visit,"fn has_rigid_aliases(&self)->bool{self.has_type_flags(TypeFlags::HAS_RIGID_ALIAS)}");
  signature(visit,"fn has_type_flags(&self,flags:TypeFlags)->bool{self.visit_with(&mut HasTypeFlagsVisitor{flags})==ControlFlow::Break(FoundFlags)}");
  signature(visit,`fn visit_region(&mut self,r:Region<I>)->Self::Result{
    if r.flags().intersects(self.flags){ControlFlow::Break(FoundFlags)}else{ControlFlow::Continue(())}}`);
  const record=root?.child("sty")?.source().implementations.find(d=>shape(d.row.slice(0,d.row.indexOf("{")),"impl<I:Interner> Flags for Region<I>"));
  need(record,"region flags");
  const row=record.row,open=row.indexOf("{",row.indexOf("match"));
  requireShape(row.slice(0,open+1),`impl<I:Interner> Flags for Region<I>{fn flags(&self)->TypeFlags{
    let mut flags=TypeFlags::empty();match self.0.get(){`,{});
  const end=groupEnd(row,open);
  requireShape(row.slice(end,groupEnd(row,row.indexOf("{",row.indexOf("{")+1))),'debug!("type_flags({:?}) = {:?}",self,flags);flags}',{});
  signature(flag,"const HAS_RIGID_ALIAS=1<<27;");
  const seen=new Set<string>();
  for(const {body} of arms(row.slice(open+1,end-1))){
    for(let i=0;i<body.length;i+=8){
      const b=shape(body.slice(i,i+8),"flags=flags|TypeFlags::@name;");
      need(b,"region flag accumulation");
      seen.add(b.name);
    }
  }
  const tokens=flag?.source().tokens;
  for(const name of seen){
    need(tokens?.some((t,i)=>t===name&&tokens[i-1]==="const"&&tokens[i+1]==="="&&tokens[i+2]==="1"&&
      tokens[i+3]==="<"&&tokens[i+4]==="<"&&/^\d+$/.test(tokens[i+5])&&Number(tokens[i+5])<27&&tokens[i+6]===";"),"nonalias flag "+name);
  }
}

export function earlyBinder(ctx:RecordIndex){
  const sty=definition(ctx.scope,"ty::EarlyBinder","type","rustc_middle::ty::sty");
  signature(sty,"pub type EarlyBinder<'tcx,T>=ir::EarlyBinder<TyCtxt<'tcx>,T>;");
  const owner=definition(sty,"ir::EarlyBinder","struct","rustc_type_ir::binder");
  const middle=sty.parent?.();
  need(middle&&owner.find(["PhantomData"])?.external==="core::marker::PhantomData","binder marker");
  definition(owner,"TypeVisitable","trait","rustc_type_ir::visit");
  definition(owner,"TypeVisitableExt","trait","rustc_type_ir::visit");
  definition(owner,"Interner","trait","rustc_type_ir::interner");
  checkedFields(owner,middle);
  const source=owner.source(),record=source.items.get("EarlyBinder")!;
  requireShape(record.row,`#[derive_where(Clone,Copy,PartialOrd,Ord,PartialEq,Hash,Debug;I:Interner,T)]
    #[derive(GenericTypeVisitable)] #[derive(Encodable_NoContext,Decodable_NoContext,StableHash_NoContext)]
    pub struct EarlyBinder<I:Interner,T>{value:T,#[derive_where(skip(Debug))]_tcx:PhantomData<fn()->I>,}`,{});
  const impl=source.implementations.filter(d=>d.row.includes("bind_iter"));
  need(impl.length===1,"early binder collection impl");
  requireShape(impl[0].row,`impl<I:Interner,T:IntoIterator<Item:TypeVisitable<I>>+Clone>EarlyBinder<I,T>{
    pub fn bind_iter(value:T)->EarlyBinder<I,T>{
      {value.clone().into_iter().for_each(|v|assert!(!v.has_rigid_aliases()));}
      EarlyBinder{value,_tcx:PhantomData}
    }}`,{});
  const rust=["use std::marker::PhantomData;use crate::visit::{TypeVisitable,TypeVisitableExt};use crate::Interner;",
    ...record.row,...impl[0].row].join(" ");
  const ts=`import { Interner, PhantomData, IntoIterator, TypeVisitable, Clone, assert } from "./${basename(owner.file,".rs")}.iter";
export interface EarlyBinder<I extends Interner, T> {
    value: T,
    _tcx: PhantomData<() => I>,
}
export class impl<I extends Interner, T extends IntoIterator<TypeVisitable<I>> & Clone<T>> {
    bind_iter(value: T): EarlyBinder<I, T> {
        value.clone().into_iter().for_each(v => assert(!v.key.arg.has_rigid_aliases()));
        return { value, _tcx: PhantomData }
    }
}
`;
  const report=checkSimilarity(owner.id+"::EarlyBinder::bind_iter",rust,ts);
  ctx.provide(owner,"iter",`export { PhantomData, assert } from "@rc2ts/host";
export type { Interner } from "rustc_type_ir/visit/@inputs";
export interface TypeVisitable<I> {
    key: { arg: { has_rigid_aliases(): boolean } };
}
export interface Clone<T> { clone(): T }
export interface IntoIterator<T> { into_iter(): { for_each(f: (v: T) => void): void } }
`);
  return {rust,ts,report,spec:ctx.provide(owner,"early",ts)};
}

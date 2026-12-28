// Derive the empty obligation from the real default of its lone Option
// field. Other cause codes cannot be constructed through this projection.
import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {decl,members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function obligationCause(ctx:RecordIndex,owner:RecordScope){
  const def=definition(owner,"LocalDefId","struct","rustc_span::def_id");
  const span=definition(owner,"Span","struct","rustc_span::span_encoding");
  definition(owner,"DUMMY_SP","const",span.id);
  definition(owner,"CRATE_DEF_ID","const",def.id);
  signature(def,"pub const CRATE_DEF_ID:LocalDefId=LocalDefId{local_def_index:CRATE_DEF_INDEX};");
  signature(def,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  signature(def,"const CRATE_DEF_INDEX=0;");
  signature(span,"pub struct Span(u64);");
  signature(span,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  const arc=owner.find(["Arc"])?.external;
  need((arc==="std::sync::Arc"||arc==="alloc::rcs::arc::Arc")&&owner.prelude("Option")&&owner.prelude("Default"),"cause handle");
  const cause=decl(binding(owner,"ObligationCause","struct"));
  const code=decl(binding(owner,"ObligationCauseCodeHandle","struct"));
  const variants=decl(binding(owner,"ObligationCauseCode","enum"));
  need(variants.row[variants.row.indexOf("{")+1]==="Misc"&&code.attrs.some(r=>r[0]==="derive"&&r.includes("Default")),
    "default cause code");
  requireShape(cause.row.slice(cause.start),`struct ObligationCause<'tcx>{
    pub span:Span,pub body_def_id:LocalDefId,code:ObligationCauseCodeHandle<'tcx>,
  }`,{});
  requireShape(code.row.slice(code.start),"struct ObligationCauseCodeHandle<'tcx>{code:Option<Arc<ObligationCauseCode<'tcx>>>,}",{});
  const impls=owner.source().implementations.filter(i=>shape(i.row.slice(0,i.row.indexOf("{")),"impl<'tcx> ObligationCause<'tcx>"));
  need(impls.length===1,"cause methods");
  const impl=impls[0].row,open=impl.indexOf("{");
  const methods=[...members(impl,open)].filter(m=>["dummy","dummy_with_span"].includes(m.row[m.start+1]));
  need(methods.length===2,"cause constructors");
  requireShape(methods[0].row,"#[inline(always)] pub fn dummy()->ObligationCause<'tcx>{ObligationCause::dummy_with_span(DUMMY_SP)}",{});
  requireShape(methods[1].row,`#[inline(always)] pub fn dummy_with_span(span:Span)->ObligationCause<'tcx>{
    ObligationCause{span,body_def_id:CRATE_DEF_ID,code:Default::default()}
  }`,{});
  const rust=["use std::sync::Arc;use rustc_span::def_id::{CRATE_DEF_ID,LocalDefId};use rustc_span::{DUMMY_SP,Span};",
    ...cause.row,...impl.slice(0,open+1),...methods.flatMap(m=>m.row),"}",...code.row].join(" ");
  ctx.provide(owner,"cause.inputs",`export type Arc<T> = Readonly<T>;
export type {Option} from "@rc2ts/compat";
export type LocalDefId = { readonly local_def_index:number };
export const CRATE_DEF_ID: LocalDefId = { local_def_index:0 };
export type Span = bigint;
export const DUMMY_SP = 0n;
export type ObligationCauseCode<T> = never;
`);
  const ts=`import { Arc, CRATE_DEF_ID, LocalDefId, DUMMY_SP, Span, Option, ObligationCauseCode } from "./${basename(owner.file,".rs")}.cause.inputs";

export interface ObligationCause<$tcx> {
    span: Span;
    body_def_id: LocalDefId;
    code: ObligationCauseCodeHandle<$tcx>;
}
export const ObligationCause = {
    dummy<$tcx>(): ObligationCause<$tcx> {
        return ObligationCause.dummy_with_span(DUMMY_SP)
    },
    dummy_with_span<$tcx>(span: Span): ObligationCause<$tcx> {
        return { span, body_def_id: CRATE_DEF_ID, code: { code: null } }
    }
};
export interface ObligationCauseCodeHandle<$tcx> {
    code: Option<Arc<ObligationCauseCode<$tcx>>>;
}
`;
  const report=checkSimilarity(owner.id+"::ObligationCause",rust,ts);
  return {rust,ts,report,spec:ctx.provide(owner,"cause",ts)};
}

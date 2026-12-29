// Select whole inherent methods, in source order. An omitted sibling is
// never part of the similarity numerator or the emitted implementation.
import {bind,print,read,type Captures} from "./choice-head";
import type {Row} from "./item-syntax";
import {attributePatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {select} from "./projection";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function methods(s:RecordScope,name:string,record:string,patterns:string[]){
  const source=s.source(),data=source.items.get(name);
  need(data,"missing record "+name);
  const head="impl<'mir,'tcx> "+name+"<'mir,'tcx>";
  const found=source.implementations.filter(d=>bind(d.row.slice(0,d.row.indexOf("{",d.start)),head));
  need(found.length===1,"unique implementation of "+name);
  const row=found[0].row,open=row.indexOf("{");
  const selected=[...data.row,...row.slice(0,open+1)];
  let a=read(data.row,record),at=0;
  for(const d of members(row,open)){
    if(at===patterns.length)break;
    const hit=bind(d.row,patterns[at],a);
    if(!hit)continue;
    a=hit;
    selected.push(...d.row);
    at++;
  }
  need(at===patterns.length,"missing "+name+" method "+patterns[at]);
  selected.push("}");
  return {selected,a};
}

function names(a:Captures,reserved:string[]){
  const used=new Set(reserved);
  for(const row of Object.values(a)){
    const k=typeName(row[0]);
    need(!used.has(k),"shadowed projection variable "+k);
    used.add(k);
  }
}


export function constGate(s:RecordScope,vars:Captures){
  const name="RustcAllowConstFnUnstable";
  const guard=print(vars,name+"(@syms,_) if @syms.contains(&@feature_gate)");
  const kinds=attributePatterns(s,"find_attr",rustTokens("tcx,def_id,"+guard),"tcx","def_id",guard);
  const variant=kinds.get(name)?.tuple;
  need(!s.find([name])&&variant?.length===2&&bind(variant[0],"ThinVec<Symbol>")&&bind(variant[1],"Span"),"feature gate list");
  return [...kinds.keys()].indexOf(name);
}

export function contextQueries(ctx:RecordIndex,s:RecordScope,api:string){
  const decls=s.source();
  const imports=select(decls.tokens,
    "use rustc_attr_ir::find_attr;",
    "use rustc_hir as hir;",
    "use rustc_hir::def_id::{DefId,LocalDefId};",
    "use rustc_middle::mir;",
    "use rustc_middle::ty::{self,PolyFnSig,TyCtxt};",
    "use rustc_span::{Symbol,bug};"
  );
  const {selected}=methods(s,"ConstCx",
    `pub struct ConstCx<'mir,'tcx>{pub body:&'mir mir::Body<'tcx>,pub tcx:TyCtxt<'tcx>,
      pub typing_env:ty::TypingEnv<'tcx>,pub const_kind:Option<hir::ConstContext>,
      }`,[
    `pub fn new(tcx:TyCtxt<'tcx>,body:&'mir mir::Body<'tcx>)->Self{let typing_env=body.typing_env(tcx);
      let const_kind=tcx.hir_body_const_context(body.source.def_id().expect_local());
      ConstCx{body,tcx,typing_env,const_kind}}`,
    `pub fn def_id(&self)->LocalDefId{self.body.source.def_id().expect_local()}`,
    `pub fn enforce_recursive_const_stability(&self)->bool{self.const_kind==Some(hir::ConstContext::ConstFn)&&(self.tcx.features().staged_api()|| self.tcx.sess.opts.unstable_opts.force_unstable_if_unmarked)&& is_fn_or_trait_safe_to_expose_on_stable(self.tcx,
      self.def_id().to_def_id())}`,
  ]);
  const functions=[
    `pub fn rustc_allow_const_fn_unstable(tcx:TyCtxt<'_>,def_id:LocalDefId,@feature_gate:Symbol,
      )->bool{find_attr!(tcx,def_id,RustcAllowConstFnUnstable(@syms,_)if @syms.contains(&@feature_gate))}`,
    `pub fn is_fn_or_trait_safe_to_expose_on_stable(tcx:TyCtxt<'_>,def_id:DefId)->bool{
      if let Some(@trait_id)=tcx.trait_of_assoc(def_id)&& tcx.is_const_trait(@trait_id){
      return is_fn_or_trait_safe_to_expose_on_stable(tcx,@trait_id);}match tcx.lookup_const_stability(def_id){
      None=>{def_id.is_local()&& tcx.features().staged_api()}Some(@stab)=>{@stab.is_const_stable()|| @stab.const_stable_indirect || tcx.intrinsic(def_id).is_some_and(|i| i.const_stable_indirect)}}}`,
  ];
  let vars:Captures={};
  for(const pattern of functions){
    const d=decls.items.get(rustTokens(pattern)[2]);
    need(d,"missing stability predicate");
    vars=read(d.row,pattern,vars);
    selected.push(...d.row);
  }
  names(vars,["def_id","tcx","attr","ConstContext","is_fn_or_trait_safe_to_expose_on_stable"]);
  const unstable=constGate(s,vars);
  const ts=print(vars,`import {Body,TyCtxt,TypingEnv,ConstContext,LocalDefId,DefId,Symbol,find_data_attr,RustcAllowConstFnUnstable} from "${api}";

export class ConstCx {
    constructor(readonly body: Body, readonly tcx: TyCtxt, readonly typing_env: TypingEnv, readonly const_kind: ConstContext | null) {}
    static new(tcx: TyCtxt, body: Body) {
        let typing_env = body.typing_env(tcx);
        let const_kind = tcx.hir_body_const_context(body.source.def_id().expect_local());
        return new ConstCx(body, tcx, typing_env, const_kind);
    }
    def_id(): LocalDefId {
        return this.body.source.def_id().expect_local();
    }
    enforce_recursive_const_stability(): boolean {
        return this.const_kind === ConstContext.ConstFn
            && (this.tcx.features().staged_api()
                || this.tcx.sess.opts.unstable_opts.force_unstable_if_unmarked)
            && is_fn_or_trait_safe_to_expose_on_stable(this.tcx, this.def_id().to_def_id());
    }
}
export function rustc_allow_const_fn_unstable(tcx: TyCtxt, def_id: LocalDefId, @feature_gate: Symbol): boolean {
    return find_data_attr(tcx, def_id, attr => attr.tag === RustcAllowConstFnUnstable && "v0" in attr && attr.v0.as_slice().includes(@feature_gate));
}
export function is_fn_or_trait_safe_to_expose_on_stable(tcx: TyCtxt, def_id: DefId): boolean {
    let @trait_id = tcx.trait_of_assoc(def_id);
    if (@trait_id !== null && tcx.is_const_trait(@trait_id)) {
        return is_fn_or_trait_safe_to_expose_on_stable(tcx, @trait_id);
    }
    let @stab = tcx.lookup_const_stability(def_id);
    if (@stab === null) {
        return def_id.is_local() && tcx.features().staged_api();
    }
    return @stab.is_const_stable()
        || @stab.const_stable_indirect
        || tcx.intrinsic(def_id)?.const_stable_indirect === true;
}
`);
  checkSimilarity(s.id+" stability",imports.concat(selected).join(" "),ts);
  ctx.provide(s,"const",ts);
  return {spec:ctx.relative(s,"const"),unstable};
}

export function dropChecker(ctx:RecordIndex,s:RecordScope,env:string,inputs:string){
  const imports=select(s.source().tokens,
    "use rustc_errors::{Diag,ErrorGuaranteed};",
    "use rustc_index::bit_set::DenseBitSet;",
    "use rustc_middle::mir::*;",
    "use rustc_span::{Span,Symbol,span_bug,sym};",
    "use super::ops::{self,NonConstOp,Status};",
    "use super::qualifs::{self,HasMutInterior,NeedsDrop,NeedsNonConstDrop};",
    "use super::resolver::FlowSensitiveAnalysis;",
    "use super::{ConstCx,Qualif};"
  );
  const q=methods(s,"Qualifs",
    `#[derive(Default)] pub(crate)struct Qualifs<'mir,'tcx>{has_mut_interior:Option<QualifResults<'mir,
      'tcx,HasMutInterior>>,needs_drop:Option<QualifResults<'mir,'tcx,NeedsDrop>>,
      needs_non_const_drop:Option<QualifResults<'mir,'tcx,NeedsNonConstDrop>>,}`,[
    `fn in_local<Q:Qualif>(@qualif_results:&mut Option<QualifResults<'mir,'tcx,Q>>,
      ccx:&'mir ConstCx<'mir,'tcx>,@query_local:Local,@query_location:Location,)->bool{let ty=ccx.body.local_decls[@query_local].ty;
      if !ty.has_opaque_types()&& !Q::in_any_value_of_ty(ccx,ty){return false;}let @qualif_results=@qualif_results.get_or_insert_with(||{
      let ConstCx{tcx,body,..}=*ccx;FlowSensitiveAnalysis::new(ccx).iterate_to_fixpoint(tcx,
      body,None).into_results_cursor(body)});@qualif_results.seek_before_primary_effect(@query_location);
      @qualif_results.get().contains(@query_local)}`,
  ]);
  const check=methods(s,"Checker",
    `pub struct Checker<'mir,'tcx>{ccx:&'mir ConstCx<'mir,'tcx>,qualifs:Qualifs<'mir,
      'tcx>,span:Span,transient_locals:Option<DenseBitSet<Local>>,error_emitted:Option<ErrorGuaranteed>,
      secondary_errors:Vec<Diag<'tcx>>,}`,[
    `pub fn new(ccx:&'mir ConstCx<'mir,'tcx>)->Self{Checker{span:ccx.body.span,ccx,
      qualifs:Default::default(),transient_locals:None,error_emitted:None,secondary_errors:Vec::new(),
      }}`,
    `pub fn check_drop_terminator(&mut self,@dropped_place:Place<'tcx>,@location:Location,
      @terminator_span:Span,){let @ty_of_dropped_place=@dropped_place.ty(self.body,
      self.tcx).ty;let needs_drop=if let Some(@local)=@dropped_place.as_local(){Qualifs::in_local(&mut self.qualifs.needs_drop,
      self.ccx,@local,@location)}else{qualifs::NeedsDrop::in_any_value_of_ty(self.ccx,
      @ty_of_dropped_place)};if !needs_drop{return;}let mut @err_span=self.span;let needs_non_const_drop=if let Some(@local)=@dropped_place.as_local(){
      @err_span=self.body.local_decls[@local].source_info.span;Qualifs::in_local(&mut self.qualifs.needs_non_const_drop,
      self.ccx,@local,@location)}else{qualifs::NeedsNonConstDrop::in_any_value_of_ty(self.ccx,
      @ty_of_dropped_place)};self.check_op_spanned(ops::LiveDrop{dropped_at:@terminator_span,
      dropped_ty:@ty_of_dropped_place,needs_non_const_drop,},@err_span,);}`,
  ]);
  names(q.a,["ccx","ty","Q","tcx","body","results","None"]);
  const vars={...q.a,...check.a};
  names(check.a,["self","qualifs","Qualifs","ops","needs_drop","needs_non_const_drop"]);
  // Rust inserts this dereference before reads of body and tcx.
  signature(s,`impl<'mir,'tcx> Deref for Checker<'mir,'tcx>{
    type Target=ConstCx<'mir,'tcx>;
    fn deref(&self)->&Self::Target{self.ccx}
  }`);
  const ts=print(vars,`import {ConstCx} from "${env}";
import {QualifResults,Span,DenseBitSet,Local,ErrorGuaranteed,Diag,Place,Location,ops,Vec,Option,None} from "${inputs}";

class Qualifs {
    has_mut_interior: QualifResults;
    needs_drop: QualifResults;
    needs_non_const_drop: QualifResults;
    constructor(ccx:ConstCx){
        const q = ccx.tcx.qualifs;
        this.has_mut_interior=new QualifResults(q.HasMutInterior);
        this.needs_drop=new QualifResults(q.NeedsDrop);
        this.needs_non_const_drop=new QualifResults(q.NeedsNonConstDrop);
    }
    static in_local(@qualif_results: QualifResults, ccx: ConstCx, @query_local: Local, @query_location: Location): boolean {
        let ty = ccx.body.local_decls[@query_local].ty;
        let Q = @qualif_results.Q;
        if (!ty.has_opaque_types() && !Q.in_any_value_of_ty(ccx, ty)) {
            return false;
        }
        let results = @qualif_results.get_or_insert_with(() => {
            let {tcx, body} = ccx;
            return tcx.FlowSensitiveAnalysis.new(ccx, Q)
                .iterate_to_fixpoint(tcx, body, None)
                .into_results_cursor(body);
        });
        results.seek_before_primary_effect(@query_location);
        return results.get().contains(@query_local);
    }
}

export interface Checker {
    ccx: ConstCx,
    qualifs: Qualifs,
    span: Span,
    transient_locals: Option<DenseBitSet<Local>>,
    error_emitted: Option<ErrorGuaranteed>,
    secondary_errors: Vec<Diag>,
    check_drop_terminator:typeof check_drop_terminator,
}
export const Checker = {
    new(ccx: ConstCx): Checker {
        return {
            span: ccx.body.span,
            ccx,
            qualifs: new Qualifs(ccx),
            transient_locals: None,
            error_emitted: None,
            secondary_errors: [],
            check_drop_terminator,
        };
    }
}
function check_drop_terminator(this: Checker, @dropped_place: Place, @location: Location, @terminator_span: Span,) {
    let self = this, qualifs = self.ccx.tcx.qualifs;
    let @ty_of_dropped_place = @dropped_place.ty(self.ccx.body, self.ccx.tcx).ty;

    let @local = @dropped_place.as_local();
    let needs_drop = @local !== null
        ? Qualifs.in_local(self.qualifs.needs_drop, self.ccx, @local, @location)
        : qualifs.NeedsDrop.in_any_value_of_ty(self.ccx, @ty_of_dropped_place);
    if (!needs_drop) {
        return;
    }
    let @err_span = self.span;
    let needs_non_const_drop;
    if ((@local = @dropped_place.as_local()) !== null) {
        @err_span = self.ccx.body.local_decls[@local].source_info.span;
        needs_non_const_drop = Qualifs.in_local(self.qualifs.needs_non_const_drop, self.ccx, @local, @location);
    } else {
        needs_non_const_drop = qualifs.NeedsNonConstDrop.in_any_value_of_ty(self.ccx, @ty_of_dropped_place);
    }

    self.ccx.tcx.check_op_spanned(self, ops.LiveDrop({
        dropped_at: @terminator_span,
        dropped_ty: @ty_of_dropped_place,
        needs_non_const_drop,
    }), @err_span,);
}
`);
  checkSimilarity(s.id+" drops",imports.concat(q.selected,check.selected).join(" "),ts);
  ctx.provide(s,"drop",ts);
  return ctx.relative(s,"drop");
}

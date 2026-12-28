// Resolve the concrete key and payload of a lint query, including the
// stable-to-unstable attribute identifier and the diagnostic it reports.
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordBinding,RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";

function templates(message:RecordBinding,reason:RecordBinding){
  const d=decl(message),r=decl(reason);
  need(message.owner===reason.owner&&r.attrs.length===2&&shape(r.attrs[0],"derive(Subdiagnostic)")&&
    shape(r.attrs[1],'note("{$rationale}")')&&shape(r.row.slice(r.start),"struct "+reason.name+" {pub rationale:Symbol,}")&&
    d.attrs.length===2&&shape(d.attrs[0],"derive(Diagnostic)")&&d.attrs[1].length===4&&
    d.attrs[1][0]==="diag"&&d.attrs[1][1]==="("&&d.attrs[1][3]===")","diagnostic titles");
  const row=d.row.slice(d.start),i=row.indexOf("note");
  need(i>0&&shape(row.slice(0,i),"struct "+message.name+"{#[subdiagnostic]pub rationale:Option<"+reason.name+">,#[")&&
    row[i+1]==="("&&shape(row.slice(i+3),")]pub note:bool,}"),"diagnostic fields");
  const diag=stringToken(d.attrs[1][2]),note=stringToken(row[i+2]);
  need(diag&&note&&!/[{}]/.test(diag+note),"invalid diagnostic format");
  return `{ readonly diag: ${JSON.stringify(diag)}; readonly note: ${JSON.stringify(note)}; readonly rationale: "{$rationale}" }`;
}

export function fulfilledInputs(ctx:RecordIndex,uses:Use[]){
  const {scope}=ctx,names=new Map<string,RecordBinding>();
  let attr=false;
  for(const u of uses){
    need(!u.glob&&u.local===u.path.at(-1)&&!names.has(u.local),"unexpected query import");
    if(u.local==="find_attr"){
      need(!attr&&scope.macro(u.path)?.owner.id==="rustc_attr_ir","unknown attribute helper");
      attr=true;continue;
    }
    const b=scope.find(u.path);
    need(b&&sameBinding(scope.find([u.local]),b),"unverified query import "+u.local);
    names.set(u.local,b);
  }
  function take(name:string,owner:string,kind:string){
    const b=names.get(name);
    need(b&&b.name===name&&b.kind===kind&&b.owner.id===owner,"unresolved "+name);
    names.delete(name);
    return b;
  }
  const ty=take("TyCtxt","rustc_middle::ty::context","struct").owner;
  const query=take("Providers","rustc_middle::queries","struct").owner;
  const e=take("LintExpectation","rustc_middle::lint","struct");
  const tag=take("LintExpectationId","rustc_lint_defs","enum"),id=take("StableLintExpectationId",tag.owner.id,"struct");
  const msg=take("Expectation","rustc_lint::diagnostics","struct"),reason=take("ExpectationNote",msg.owner.id,"struct");
  const hash=names.get("FxHashSet"),symbol=names.get("Symbol");
  const lint=[...names.values()].find(b=>b.owner.id==="rustc_lint_defs::builtin"&&b.kind==="static");
  need(attr&&names.size===3&&scope.prelude("Vec")&&scope.prelude("Some")&&scope.prelude("Option")&&
    symbol?.symbolType&&(hash?.hashSet||hash?.external==="rustc_hash::FxHashSet")&&lint&&
    ctx.recordExport?.(lint.owner,lint.name,"export const "+lint.name+" = new Lint("),"lint providers");
  need(sameBinding(query.find(["StableLintExpectationId"]),id)&&sameBinding(query.find(["LintExpectation"]),e)&&
    sameBinding(e.owner.find(["Symbol"]),symbol)&&sameBinding(msg.owner.find(["Symbol"]),symbol),"payload identity");
  signature(tag.owner,"pub enum LintExpectationId { Unstable(UnstableLintExpectationId),Stable(StableLintExpectationId),}");
  signature(tag.owner,"pub struct UnstableLintExpectationId {pub attr_id:AttrId,pub lint_index:u16,}");
  signature(id.owner,"pub struct StableLintExpectationId {pub hir_id:HirId,pub lint_index:u16,}");
  need(decl(id).attrs.some(a=>a[0]==="derive"&&a.includes("Copy"))&&
    decl(e).attrs.some(a=>a[0]==="derive"&&a.includes("Clone")),"slice element Clone");
  signature(e.owner,"pub struct LintExpectation {pub reason:Option<Symbol>,pub emission_span:Span,"+
    "pub is_unfulfilled_lint_expectations:bool,pub lint_tool:Option<Symbol>,}");
  signature(e.owner,"pub expectations:Vec<(StableLintExpectationId,LintExpectation)>,");
  signature(query,"query hir_crate_items(_:())->&'tcx rustc_middle::hir::ModuleItems{");
  signature(query,"query shallow_lint_levels_on(key:hir::OwnerId)->&'tcx rustc_middle::lint::ShallowLintLevelMap{");
  signature(scope.find(["rustc_middle","hir"])?.owner.child("hir"),"pub fn owners(&self)->impl Iterator<Item=OwnerId>{");
  signature(ty.parent?.(),"impl<'tcx> rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for hir::HirId {"+
    "fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]");
  signature(ty,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(ty,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,"+
    "decorator:impl for<'a> Diagnostic<'a>,){");
  signature(ty.find(["DiagCtxtHandle"])?.owner,"pub fn steal_fulfilled_expectation_ids(&self)->FxIndexSet<LintExpectationId>{");
  return {query,lint,template:templates(msg,reason)};
}

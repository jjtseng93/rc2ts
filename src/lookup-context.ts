// A caller supplies the compiler queries. Check their owners and signatures,
// then bind to the actual language-item table and target-specification enum.
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordBinding,RecordIndex} from "./record-index";
import {recordFamily} from "./record-modules";
import {shape} from "./record-repetitions";
import {tableColumns} from "./table-enum";
import {need} from "./traversal-model";
import {matchesNumericEnum,numericEnum} from "./unit-enum";
import type {Use} from "./use";

function enumModel(b:RecordBinding){
  const {row,start}=decl(b);
  need(b.kind==="enum"&&row[start+2]==="{","expected unit enum");
  const model=numericEnum(b.name,row.slice(start+3,-1),b.owner.id+"::"+b.name);
  return {ts:model.ts,names:new Set(model.discriminants.keys())};
}

export function strategy(ctx:RecordIndex){
  const b=ctx.scope.find(["PanicStrategy"]),target=b?.owner.find(["Target"]);
  need(b?.kind==="enum"&&b.owner.id==="rustc_target::spec"&&target?.owner===b.owner,"strategy provider");
  const model=enumModel(b);
  return {names:model.names,publish(){
    const family=recordFamily(ctx,target),group=family.groups.get(target.owner);
    need(group&&matchesNumericEnum(group.ts,model.ts),"inconsistent panic strategy");
    for(const s of family.full.keys())ctx.link(s);
    for(const g of family.groups.values())ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
    return group.spec;
  }};
}

function diagnostic(ctx:RecordIndex){
  const {scope}=ctx,b=scope.find(["crate","diagnostics","RequiresLangItem"]);
  const span=scope.find(["Span"]);
  need(span?.owner.id==="rustc_span::span_encoding"&&b?.kind==="struct"&&
    sameBinding(b.owner.find(["Span"]),span)&&b.owner.find(["Symbol"])?.symbolType,"diagnostic types");
  const {attrs,row,start}=decl(b);
  need(attrs.length===2&&shape(attrs[0],"derive(Diagnostic)")&&attrs[1].length===4&&attrs[1][0]==="diag"&&
    attrs[1][1]==="("&&attrs[1][3]===")"&&shape(row.slice(start),
      "struct RequiresLangItem {#[primary_span] pub span:Span,pub name:Symbol,}"),"unexpected primary diagnostic");
  const parts=stringToken(attrs[1][2])?.split("{$name}");
  need(parts?.length===2&&!parts.some(s=>/[{}]/.test(s)),"unverified diagnostic format");
  return JSON.stringify(parts[0])+" + name + "+JSON.stringify(parts[1]);
}

export function lookupContext(ctx:RecordIndex,uses:Use[]){
  const {scope}=ctx;
  const expected=new Set(["rustc_attr_ir::lang_items::LangItem","rustc_hir::def_id::DefId","rustc_span::Span",
    "rustc_target::spec::PanicStrategy","crate::ty","crate::ty::Asyncness","crate::ty::TyCtxt"]);
  for(const u of uses){
    const b=scope.find(u.path);
    need(!u.glob&&u.local===u.path.at(-1)&&expected.delete(u.path.join("::"))&&b&&
      sameBinding(scope.find([u.local]),b),"unexpected lookup import "+u.local);
  }
  need(!expected.size&&scope.primitive("bool")&&["Some","Option","None","matches"].every(n=>scope.prelude(n)),
    "unresolved lookup bindings");
  const ty=scope.find(["TyCtxt"]),session=scope.find(["rustc_session","Session"]),errors=scope.find(["rustc_errors","DiagCtxtHandle"]);
  need(ty?.owner.id==="rustc_middle::ty::context"&&session&&errors&&sameBinding(ty.owner.find(["Session"]),session)&&
    sameBinding(ty.owner.find(["DiagCtxtHandle"]),errors),"unresolved query context");
  signature(ty.owner,"pub sess:&'tcx Session,");
  signature(ty.owner,"pub fn lang_items(self)->&'tcx rustc_attr_ir::lang_items::LanguageItems { self.get_lang_items(()) }");
  signature(ty.owner,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{self.sess.dcx()}");
  signature(session.owner,"pub fn panic_strategy(&self)->PanicStrategy {");
  signature(errors.owner,"pub fn emit_fatal(self,fatal:impl Diagnostic<'a>)->! {");
  const id=scope.find(["DefId"]),kind=scope.find(["ty","ClosureKind"]),async=scope.find(["Asyncness"]);
  need(id?.owner.id==="rustc_span::def_id"&&decl(id).attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq"))&&
    kind?.owner.id==="rustc_type_ir"&&async?.owner.id==="rustc_middle::ty","lookup value types");
  signature(id.owner,"pub struct DefId { pub index:DefIndex, pub krate:CrateNum, }");
  const table=scope.find(["LangItem"])?.owner;
  need(table&&sameBinding(table.find(["DefId"]),id)&&ctx.recordExport?.(table,"LanguageItems","export class LanguageItems {")&&
    ctx.recordExport(table,"LangItem","export const LangItem:"),
    "expected translated language items");
  const call=table.source().calls.filter(({definition})=>definition.some((t,i)=>
    t==="enum"&&shape(definition.slice(i-1,i+3),"pub enum LangItem {")));
  need(call.length===1,"unknown table definition");
  const rows=tableColumns(call[0].row.slice(3,-1),3);
  const panic=strategy(ctx);
  return {panic,message:diagnostic(ctx),variants:new Set(rows.map(r=>r.variant)),getters:new Set(rows.map(r=>r.method)),
    kinds:enumModel(kind).names,modes:enumModel(async).names,
    publish(){
      const language=ctx.link(table),spec=panic.publish(),closure=ctx.typeImport(scope,["ty","ClosureKind"]),
        asyncness=ctx.typeImport(scope,["Asyncness"]);
      const contract=ctx.inputs(scope,`import type { LanguageItems } from "${language}";
import type { PanicStrategy } from "${spec}";

export type Span = { readonly lo: number; readonly hi: number };
export interface Context<tcx> {
    lang_items(): LanguageItems;
    dcx(): { emit_fatal(d: { span: Span; name: string; message: string }): never };
    sess: { panic_strategy(): PanicStrategy };
}
`);
      return {language,spec,contract,closure,asyncness};
    }};
}
export type Lookup=ReturnType<typeof lookupContext>;

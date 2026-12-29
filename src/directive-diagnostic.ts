// Expand an optional, verbose replacement suggestion. The actual
// diagnostic (including the derive-site hygiene check) is only created
// when the buffered EmitAttribute is consumed.
import {read,type Captures} from "./choice-head";
import {diagnosticState} from "./diagnostic-state";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";

const q=(s:string)=>JSON.stringify(s);
function derive(scope:RecordScope,a:Captures){
  const owner=binding(scope,"FormatWarning").owner;
  const item=(id:string)=>{
    const d=owner.source().items.get(id);
    need(d&&scope.find(["diagnostics",id])?.owner===owner,"missing attribute message "+id);
    return d.row;
  };
  const diag=a.diagnostic[0],sub=a.suggestion[0];
  const b=read(item(diag),`#[derive(Diagnostic)] #[diag(@@message)]
    pub(crate) struct @diagnostic{#[subdiagnostic] pub @typo:Option<@suggestion>,}`,a);
  const c=read(item(sub),`#[derive(Subdiagnostic)]
    #[suggestion(@@note,style="verbose",code=@@code,applicability="machine-applicable")]
    pub(crate) struct @suggestion{#[primary_span]pub @span:Span,pub @replacement:Symbol,}`,a);
  const message=stringToken(b.message[0]),note=stringToken(c.note[0]);
  need(message!==undefined&&note!==undefined&&!/[{}]/.test(message+note)&&
    stringToken(c.code[0])==="{"+a.replacement[0]+"}","unsupported suggestion formatting");
  return {message,note,diag,sub};
}
export function caller(ctx:RecordIndex,source:string,method="into_diag"){
  const offsets:number[]=[],tokens=rustTokens(source,false,offsets),i=tokens.indexOf(method);
  need(ctx.sourcePath&&i>0&&tokens.lastIndexOf(method)===i,"ambiguous diagnostic call site");
  const rows=source.slice(0,offsets[i]).split("\n");
  return "Location.caller("+q(ctx.sourcePath)+", "+rows.length+", "+(Array.from(rows.at(-1)!).length+1)+")";
}
export function emitAttribute(ctx:RecordIndex,parser:RecordScope,sites:readonly string[]=[]){
  const {scope}=ctx;
  const lint=binding(scope,"LintId","struct"),session=ctx.typeImport(parser,["rustc_session","Session"],true);
  signature(lint.owner,"pub struct LintId{pub lint:&'static Lint,}");
  signature(lint.owner,"pub fn of(lint:&'static Lint)->LintId{LintId{lint}}");
  signature(parser,`pub struct EmitAttribute(pub Box<dyn for<'a> FnOnce(DiagCtxtHandle<'a>,Level,&Session)->Diag<'a>+DynSend+DynSync+'static,>,);`);
  for(const n of ["Span","LintId","Diagnostic","MultiSpan","EmitAttribute"])
    need(sameBinding(scope.find([n]),binding(parser,n)),"inconsistent attribute input "+n);
  const {origin,multi,provider}=diagnosticState({...ctx,scope:parser});
  const errors=binding(parser,"Diag").owner;
  signature(errors,`pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}`);
  const header=`export type LintId = { readonly lint: typeof ${sites[0]??"lint"} };
export const LintId = { of(lint: LintId["lint"]): LintId { return { lint }; } };

type Callback = <a>(dcx: DiagCtxtHandle<a>, level: Level, sess: Session) => Diag<a>;
`;
  // Distinct move closures capture different payloads. Keep one slot per
  // call site and dispatch through the same FnOnce entry point.
  if(sites.length){
    need(new Set(sites).size===sites.length,"duplicate attribute emission site");
    const fields=sites.map((_,i)=>"slot"+i);
    const emit=header+`class Emission {
    readonly v0: Callback;
${fields.map(n=>"    "+n+": Callback | null = null;").join("\n")}
    constructor() {
        let used = false;
        this.v0 = (dcx, level, sess) => {
            if (used) throw Error("FnOnce already consumed");
            used = true;
${fields.map(n=>"            if (this."+n+") return this."+n+"(dcx, level, sess);").join("\n")}
            throw Error("empty attribute emission");
        };
    }
}
export type EmitAttribute = { readonly v0: Callback };
export const EmitAttribute = {
${sites.map((site,i)=>`    ${site}(callback: Callback): EmitAttribute {
        const value = new Emission();
        value.${fields[i]} = callback;
        return value;
    },`).join("\n")}
};
`;
    return {origin,multi,provider,session,errors,emit};
  }
  return {origin,multi,provider,session,errors,emit:header+`class Emission {
    readonly v0: Callback;
    constructor(callback: Callback) {
        let used = false;
        this.v0 = (dcx, level, sess) => {
            if (used) throw Error("FnOnce already consumed");
            used = true;
            return callback(dcx, level, sess);
        };
    }
}
export type EmitAttribute = { readonly v0: Callback };
export function EmitAttribute(callback: Callback): EmitAttribute {
    return new Emission(callback);
}

`};
}
export function attributeDiagnostics(ctx:RecordIndex,source:string,parser:RecordScope,a:Captures){
  const {scope}=ctx,{diag,sub,message,note}=derive(scope,a);
  const {origin,multi,provider,session,errors,emit}=emitAttribute(ctx,parser);
  signature(parser,"pub(crate) features:Option<&'sess Features>,");
  signature(binding(parser,"Features").owner,"pub fn enabled(&self,feature:Symbol)->bool");
  signature(binding(scope,"PathSegment").owner,"pub fn span(&self)->Span");
  const search=binding(scope,"find_best_match_for_name","fn").owner;
  signature(search,"pub fn find_best_match_for_name(candidates:&[Symbol],lookup:Symbol,dist:Option<usize>,)->Option<Symbol>");
  need(ctx.load(search)?.includes("export function find_best_match_for_name(candidates: readonly Symbol[], lookup: Symbol, dist: Option<usize>): Option<Symbol>"),"missing verified edit-distance provider");
  const path=ctx.link(search),span=q(ctx.relative(errors,"state_api")),at=caller(ctx,source);
  need(a.typo[0]==="typo"&&a.span[0]==="span"&&a.replacement[0]==="typo_name","unexpected suggestion access");
  const code=`import type { DiagCtxtHandle, Level } from ${q(origin)};
import type { Session } from ${q(session)};
import { Diag } from ${q(provider)};
import type { SuggestionSpan } from ${span};
import type { UNKNOWN_DIAGNOSTIC_ATTRIBUTES as lint } from "rustc_lint_defs/builtin";
import { Location } from "@rc2ts/host";
export { MultiSpan } from ${q(multi)};
export { find_best_match_for_name } from ${q(path)};

export interface PathSegment { ident: { name: string }; span(): SuggestionSpan }
export interface Features { enabled(feature: string): boolean }
${emit}type Replacement = { span: SuggestionSpan; typo_name: string };
class ${diag} {
    constructor(readonly typo: Replacement | null) {}
    into_diag<a>(dcx: DiagCtxtHandle<a>, level: Level) {
        const diag = Diag.new(dcx, level, ${q(message)}, ${at});
        if (this.typo) {
            diag.span_suggestion_verbose(this.typo.span, ${q(note)}, this.typo.typo_name, "MachineApplicable");
        }
        return diag;
    }
}
export const diagnostics = {
    ${sub}: (payload: Replacement) => payload,
    ${diag}: (payload: { typo: Replacement | null }) => new ${diag}(payload.typo),
};
`;
  ctx.provide(scope,"unknown",code);
}

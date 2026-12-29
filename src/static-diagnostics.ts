// Read the derive inputs for static lifetime errors and retain their
// suggestion, span and applicability metadata at the emitter boundary.
import {read} from "./choice-head";
import {diagnosticState} from "./diagnostic-state";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function staticDiagnostics(ctx:RecordIndex){
  const s=ctx.scope;
  const name="IntroducesStaticBecauseUnmetLifetimeReq";
  const d=definition(s,name,"struct","rustc_trait_selection::diagnostics");
  definition(s,"ImplicitStaticLifetimeSubdiag","enum",d.id);
  definition(s,"DoesNotOutliveStaticFromImpl","enum",d.id);
  definition(s,"MismatchedStaticLifetime","struct",d.id);
  const diag=definition(d,"Diag","struct","rustc_errors::diagnostic");
  signature(diag.parent?.(),"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  signature(d,"pub(crate) struct "+name+"{pub unmet_requirements:MultiSpan,pub binding_span:Span,}");
  const messages=definition(s,"MultiSpan","struct","rustc_error_messages");
  definition(d,"MultiSpan","struct",messages.id);
  signature(messages,"impl From<Vec<Span>> for MultiSpan{fn from(spans:Vec<Span>)->MultiSpan{MultiSpan::from_spans(spans)}}");
  definition(s,"ErrorGuaranteed","struct","rustc_span");
  const span=definition(d,"Span","struct","rustc_span::span_encoding");
  signature(span,"pub fn is_dummy(self)->bool{match self.kind(){");
  signature(span.parent?.(),"pub fn shrink_to_hi(self)->Span{let span=self.data_untracked();span.with_lo(span.hi)}");
  need(d.macro(["msg"])?.owner.id==="rustc_macros","static lifetime message");
  const t=d.source().tokens;
  const start=t.findIndex((n,i)=>n==="impl"&&t[i+1]==="Subdiagnostic"&&t[i+2]==="for"&&t[i+3]===name);
  need(start>=0,"unmet requirement subdiagnostic");
  const impl=t.slice(start,itemEnd(t,start));
  const m=read(impl,`impl Subdiagnostic for IntroducesStaticBecauseUnmetLifetimeReq{
    fn add_to_diag(mut self,diag:&mut Diag<'_>){
      self.unmet_requirements.push_span_label(self.binding_span,msg!(@@label),);
      diag.span_note(self.unmet_requirements,msg!(@@note),);
    }
  }`);
  const items=d.source().items;
  const a=read(items.get("MismatchedStaticLifetime")!.row,`#[derive(Diagnostic)] #[diag(@@message)]
    pub(crate) struct MismatchedStaticLifetime<'a>{
      #[primary_span] pub cause_span:Span,
      #[subdiagnostic] pub unmet_lifetime_reqs:IntroducesStaticBecauseUnmetLifetimeReq,
      #[subdiagnostic] pub expl:Option<note_and_explain::RegionExplanation<'a>>,
      #[subdiagnostic] pub does_not_outlive_static_from_impl:DoesNotOutliveStaticFromImpl,
      #[subdiagnostic] pub implicit_static_lifetimes:Vec<ImplicitStaticLifetimeSubdiag>,
    }`,m);
  const b=read(items.get("DoesNotOutliveStaticFromImpl")!.row,`#[derive(Subdiagnostic)]
    pub(crate) enum DoesNotOutliveStaticFromImpl{
      #[note(@@spanned)] Spanned{#[primary_span] span:Span,},
      #[note(@@unspanned)] Unspanned,
    }`,a);
  const c=read(items.get("ImplicitStaticLifetimeSubdiag")!.row,`#[derive(Subdiagnostic)]
    pub(crate) enum ImplicitStaticLifetimeSubdiag{
      #[note(@@implicit)] Note{#[primary_span] span:Span,},
      #[suggestion(@@suggest,style=@@style,code=@@code,applicability=@@applicability)] Sugg{#[primary_span] span:Span,},
    }`,b);
  const lit=(key:string)=>{
    const value=stringToken(c[key][0]);
    need(value!==undefined,"diagnostic "+key);
    return JSON.stringify(value);
  };
  const {multi,provider}=diagnosticState({...ctx,scope:diag});
  const code=`export class SubdiagnosticForIntroducesStaticBecauseUnmetLifetimeReq {
    static add_to_diag<T>(self:IntroducesStaticBecauseUnmetLifetimeReq,diag:Diag<T>){
        self.unmet_requirements.push_span_label(self.binding_span,msg(${lit("label")}));
        diag.span_note(self.unmet_requirements,msg(${lit("note")}));
    }
}`;
  checkSimilarity(d.id+"::"+name,impl.join(" "),code);
  const notes=definition(s,"note_and_explain::RegionExplanation","struct",d.id+"::note_and_explain");
  need(ctx.load(notes)?.includes("export class RegionExplanation "),"translated region explanation");
  const mod=ctx.link(notes),api=mod+"/@api";
  const src=ctx.provide(d,"static",`import type {Span} from "${api}";
import type {RegionExplanation} from "${mod}";
import {Diag} from "${provider}";
import {msg} from "${api}";
import {MultiSpan} from "${multi}";
export {MultiSpan};
export type IntroducesStaticBecauseUnmetLifetimeReq={unmet_requirements:MultiSpan;binding_span:Span};
${code}
export const DoesNotOutliveStaticFromImpl={
    Spanned(span:Span){return {tag:"Spanned",message:${lit("spanned")},span} as const},
    Unspanned:{tag:"Unspanned",message:${lit("unspanned")},span:null} as const
};
export const ImplicitStaticLifetimeSubdiag={
    Note(span:Span){return {tag:"Note",span,message:${lit("implicit")}} as const},
    Sugg(span:Span){return {tag:"Sugg",span,message:${lit("suggest")},style:${lit("style")},code:${lit("code")},applicability:${lit("applicability")}} as const}
};
export type ImplicitStaticLifetimeSubdiag=ReturnType<typeof ImplicitStaticLifetimeSubdiag.Note|typeof ImplicitStaticLifetimeSubdiag.Sugg>;
export interface MismatchedStaticLifetime{
    cause_span:Span;
    unmet_lifetime_reqs:IntroducesStaticBecauseUnmetLifetimeReq;
    expl:RegionExplanation|null;
    does_not_outlive_static_from_impl:ReturnType<typeof DoesNotOutliveStaticFromImpl.Spanned>|typeof DoesNotOutliveStaticFromImpl.Unspanned;
    implicit_static_lifetimes:ImplicitStaticLifetimeSubdiag[];
    message:string;
}
export const MismatchedStaticLifetime={message:${lit("message")}};
`);
  return {src,api,mod};
}

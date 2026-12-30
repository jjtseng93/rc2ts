// Hand-written operations mixed with derive output. These are matched
// by their operands and checked layouts, including borrowed lifetimes.
import {bind} from "./choice-head";
import {implementation,members,msg,record,text} from "./diagnostic-action";
import {checkedCode,interpolate} from "./diagnostic-derive";
import type {DiagnosticSchema} from "./diagnostic-schema";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";

const q=JSON.stringify;
const diag="fn into_diag(self,dcx:DiagCtxtHandle<'@life>,level:Level)->Diag<'@life>";
const add="fn add_to_diag(self,diag:&mut Diag<'_>)";
export function patternAction(model:DiagnosticSchema,row:Row){
  const s=model.scope;
  const tool=bind(row,"impl Subdiagnostic for @name{"+add+`{
    diag.span_note(self.@sig,msg!(@@note),);
    let @lo=self.@body.shrink_to_lo();
    let @hi=self.@body.shrink_to_hi();
    diag.tool_only_multipart_suggestion(msg!(@@suggest),vec![(@lo,@@prefix.into()),(@hi,@@suffix.into())],
      Applicability::MachineApplicable,);
  }}`);
  if(tool){
    const b=record(model,tool,"struct");
    need(!b.params.length&&tool.lo[0]!==tool.hi[0]&&s.prelude("vec"),"invalid edit endpoints");
    members(b,tool,{sig:"Span",body:"Span"});
    definition(s,"Applicability","enum","rustc_lint_defs");
    signature(definition(s,"Diag","struct","rustc_errors::diagnostic"),
      "pub fn tool_only_multipart_suggestion(&mut self,msg:impl Into<DiagMessage>,suggestion:Vec<(Span,String)>,applicability:Applicability,)->&mut Self{self.multipart_suggestion_with_style(msg,suggestion,applicability,SuggestionStyle::CompletelyHidden,)}");
    return {b,sub:true,ts:implementation(b,"add_to_diag<$a>(self: "+b.type+", diag: Diag<$a>): void",[
      "diag.span_note(self."+tool.sig+", "+msg(tool.note)+");",
      "let body_start = self."+tool.body+".shrink_to_lo();",
      "let body_end = self."+tool.body+".shrink_to_hi();",
      "diag.multipart_suggestion_with_style("+msg(tool.suggest)+", [",
      "    { span: body_start, snippet: "+q(text(tool.prefix))+" },",
      "    { span: body_end, snippet: "+q(text(tool.suffix))+" },",
      '], "MachineApplicable", "CompletelyHidden");'])};
  }
  const annotate=bind(row,"impl<'@region>Subdiagnostic for @name<'@region>{"+add+`{
    diag.arg(@@key,self.@field);
    let mut spans=MultiSpan::from(self.@span);
    for @element{@label} in self.@variants {spans.push_span_label(@label,msg!(@@variant));}
    diag.span_note(spans,msg!(@@message));
  }}`);
  if(annotate){
    const a=annotate,b=record(model,a,"struct"),item=record(model,{name:a.element},"struct");
    need(!item.params.length&&b.params.length===1&&b.params[0]==="$"+a.region[0],"invalid annotation types");
    members(item,a,{label:"Span"});
    members(b,a,{field:"Ty<'"+a.region+">",span:"Span",variants:"Vec<"+item.name+">"});
    return {b,sub:true,related:item,ts:implementation(b,
      "add_to_diag<$diag, "+b.params[0]+">(self: "+b.type+", diag: Diag<$diag>): void",[
        "diag.arg("+q(text(a.key))+", self."+a.field+".into_diag_arg(diag.deref_mut()));",
        "let spans = MultiSpan.from(self."+a.span+");",
        "for (const { "+a.label+" } of self."+a.variants+") {",
        "    spans.push_span_label("+a.label+", "+msg(a.variant)+");",
        "}",
        "diag.span_note(spans, "+msg(a.message)+");"])};
  }
  const forward=bind(row,"impl<'@life,'@region>Diagnostic<'@life>for @name<'@region>{#[track_caller]"+diag+`{
    let mut diag=self.@inner.into_diag(dcx,level);
    if let Some(@count)=self.@countField{diag.arg(@@key,@count);}
    diag
  }}`);
  if(forward){
    const a=forward,b=record(model,a,"struct"),inner=b.payloads[0].fields.get(a.inner[0]);
    const tag=inner?.raw.split("<",1)[0],child=tag&&model.records.get(tag);
    const life="$"+a.life[0],region="$"+a.region[0];
    need(child&&child.derive==="Diagnostic"&&child.params.length===1&&s.prelude("Some")&&
      b.params.length===1&&b.params[0]===region&&life!==region,"invalid diagnostic delegation");
    members(b,a,{inner:child.name+"<'"+a.region+">",countField:"Option<usize>"});
    const nested=child.name+"_into_diag";
    return {b,nested,ts:implementation(b,"into_diag<"+life+", "+region+">(self: "+b.type+
      ", dcx: DiagCtxtHandle<"+life+">, level: Level, at: Loc): Diag<"+life+">",[
      "let diag = "+nested+"(self."+a.inner+", dcx, level, at);",
      "if (self."+a.countField+" !== null) {",
      "    diag.deref_mut().args.set("+q(text(a.key))+", IntoDiagArg.into_diag_arg(self."+a.countField+"));",
      "}",
      "return diag;"])};
  }
  const a=bind(row,"impl<'@life>Diagnostic<'@life>for @name<'_,'_>{"+diag+`{
    let mut diag=Diag::new(dcx,level,msg!(@@title));
    diag.span(self.@scrut);
    diag.code(@code);
    let peeled_ty=self.@field.peel_refs();
    diag.arg(@@key,self.@field);
    diag.arg(@@peeledKey,peeled_ty);
    if let ty::Adt(def,_)=peeled_ty.kind(){
      let def_span=self.@cx.tcx.hir_get_if_local(def.did())
        .and_then(|node|node.ident()).map(|ident|ident.span)
        .unwrap_or_else(||self.@cx.tcx.def_span(def.did()));
      let mut span:MultiSpan=def_span.into();
      span.push_span_label(def_span,@@empty);
      diag.span_note(span,msg!(@@definition));
    }
    let is_non_exhaustive=matches!(self.@field.kind(),ty::Adt(def,_) if def.variant_list_has_applicable_non_exhaustive());
    if is_non_exhaustive {diag.note(msg!(@@nonExhaustive));}else{diag.note(msg!(@@regular));}
    if let ty::Ref(_,sub_ty,_)=self.@field.kind(){
      if !sub_ty.is_inhabited_from(self.@cx.tcx,self.@cx.module,self.@cx.typing_env){
        diag.note(msg!(@@reference));
      }
    }
    let sm=self.@cx.tcx.sess.source_map();
    if let Some(braces_span)=self.@braces{
      let (indentation,more)=if let Some(snippet)=sm.indentation_before(self.@scrut){
        (format!(@@indent),@@more)
      }else{(@@flat.to_string(),@@none)};
      diag.span_suggestion_verbose(braces_span,msg!(@@suggest),format!(@@replacement),Applicability::HasPlaceholders,);
    }else{diag.help(msg!(@@help));}
    diag
  }}`);
  if(!a)return;
  const b=record(model,a,"struct"),[p,l]=b.params.map(x=>"'"+x.slice(1));
  need(b.params.length===2&&b.params.every(x=>x.startsWith("$")&&x!=="$diag")&&
    ["format","Some","matches"].every(k=>s.prelude(k))&&text(a.key)!==text(a.peeledKey),
    "unverified pattern context inputs");
  definition(s,"Applicability","enum","rustc_lint_defs");
  members(b,a,{cx:"&"+p+"RustcPatCtxt<"+p+","+l+">",scrut:"Span",braces:"Option<Span>",field:"Ty<"+l+">"});
  const cx="self."+a.cx,field="self."+a.field,context=cx+".tcx";
  const indent=interpolate(text(a.indent),id=>{need(id==="snippet","unexpected format argument");return id;});
  const replacement=interpolate(text(a.replacement),id=>{
    need(id==="indentation"||id==="more","invalid match suggestion capture");return id;
  });
  const method="into_diag<$diag, "+b.params.join(", ")+" extends "+b.params[0]+">(self: "+b.type+
    ", dcx: DiagCtxtHandle<$diag>, level: Level, at: Loc): Diag<$diag>";
  return {b,ts:implementation(b,method,[
    "let diag = Diag.new(dcx, level, "+msg(a.title)+", at);",
    "diag.deref_mut().span = MultiSpan.from_span(self."+a.scrut+");",
    "diag.code("+checkedCode(model,a.code[0])+");",
    "let peeled_ty = "+field+".peel_refs();",
    "diag.arg("+q(text(a.key))+", "+field+".into_diag_arg(diag.deref_mut()));",
    "diag.arg("+q(text(a.peeledKey))+", peeled_ty.into_diag_arg(diag.deref_mut()));",
    "const peeled = peeled_ty.kind();",
    "if (peeled.tag === ty.Adt) {",
    "    const def = peeled.v0;",
    "    let def_span = "+context+".hir_get_if_local(def.did())?.ident()?.span ?? "+context+".def_span(def.did());",
    "    let span = MultiSpan.from(def_span);",
    "    span.push_span_label(def_span, "+q(text(a.empty))+");",
    "    diag.span_note(span, "+msg(a.definition)+");",
    "}",
    "const kind = "+field+".kind();",
    "let is_non_exhaustive = kind.tag === ty.Adt && kind.v0.variant_list_has_applicable_non_exhaustive();",
    "if (is_non_exhaustive) {",
    "    diag.note("+msg(a.nonExhaustive)+");",
    "} else {",
    "    diag.note("+msg(a.regular)+");",
    "}",
    "const original = "+field+".kind();",
    "if (original.tag === ty.Ref) {",
    "    const sub_ty = original.v1;",
    "    if (!sub_ty.is_inhabited_from("+context+", "+cx+".module, "+cx+".typing_env)) {",
    "        diag.note("+msg(a.reference)+");",
    "    }",
    "}",
    "let sm = "+context+".deref().sess.source_map();",
    "const braces_span = self."+a.braces+";",
    "if (braces_span !== null) {",
    "    const snippet = sm.indentation_before(self."+a.scrut+");",
    "    const indentation = snippet !== null ? "+indent+" : "+q(text(a.flat))+";",
    "    const more = snippet !== null ? "+q(text(a.more))+" : "+q(text(a.none))+";",
    "    diag.span_suggestion_verbose(braces_span, "+msg(a.suggest)+",",
    "        "+replacement+', "HasPlaceholders");',
    "} else {",
    "    diag.help("+msg(a.help)+");",
    "}",
    "return diag;"])};
}

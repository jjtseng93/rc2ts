import {check_item} from "../output/rustc_hir_analysis/src/coherence/unsafety";
import type {Diag,ErrorGuaranteed,DefId,LocalDefId,Safety,ImplPolarity,Applicability,TraitRef,ImplTraitHeader,TyCtxt,Span} from "../output/rustc_hir_analysis/src/coherence/@unsafety";
import {LangItem} from "../output/rustc_attr_ir/src/lang_items.LangItem";

function verify(ok:boolean){if(!ok)throw Error("invalid diagnostic");}
class Range implements Span{
  constructor(readonly start:number,readonly end:number){}
  lo(){return this.start;}
  with_hi(hi:number){return new Range(this.start,hi);}
  shrink_to_lo(){return new Range(this.start,this.start);}
}
class Report implements Diag {
  code=0;
  note="";
  suggestion="";
  replacement="";
  applicability:Applicability="Unspecified";
  start=0;
  end=0;
  message="";
  lookups=0;
  emitted=false;
  readonly guar={} as ErrorGuaranteed;
  with_code(code:number){this.code=code;return this;}
  with_note(text:string){this.note=text;return this;}
  with_span_suggestion_verbose(span:Span,message:string,suggestion:string,applicability:Applicability){
    const range=span as Range;
    this.start=range.start;this.end=range.end;this.suggestion=message;
    this.replacement=suggestion;this.applicability=applicability;
    return this;
  }
  emit_err(){verify(!this.emitted);this.emitted=true;return this.guar;}
}
export function check(trait:Safety,impl:Safety,polarity:ImplPolarity,dangle:boolean,copy=false,unsafeFields=false,reported=true){
  const report=new Report(),id={} as DefId,local={} as LocalDefId,span=new Range(11,50);
  const ref:TraitRef={
    print_trait_sugared(){return copy?"Copy":"測試🌕";},
    self_ty(){return {has_unsafe_fields(){verify(copy);return unsafeFields;},to_string(){return "T🧶";}};}
  };
  const header:ImplTraitHeader={safety:impl,polarity,trait_ref:{
    instantiate_identity(){return {skip_norm_wip(){return ref;}};},
    skip_binder(){verify(copy);return ref;}
  }};
  const tcx:TyCtxt={
    is_lang_item(d,item){verify(d===id&&item===LangItem.Copy);return copy;},
    generics_of(d){verify(d===local);return {own_params:[{pure_wrt_drop:false},{pure_wrt_drop:dangle}]};},
    def_span(d){verify(d===local);report.lookups++;return span;},
    dcx(){return {has_errors(){return reported?report.guar:null;},struct_span_err(s,m){verify(s===span);report.message=m;return report;}};}
  };
  const r=check_item(tcx,local,header,{def_id:id,safety:trait});
  verify(r.ok?!report.emitted:report.emitted&&r.error===report.guar);
  return report;
}
if(import.meta.main){
  console.log(check("Safe","Unsafe","Positive",false).message);
  console.log(check("Safe","Safe","Positive",true).code);
  console.log(check("Safe","Safe","Positive",false,true,true).note);
  console.log(check("Unsafe","Unsafe","Negative",true).emitted);
}

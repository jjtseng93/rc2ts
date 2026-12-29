import {staticInputs} from "./static-inputs";
// Report an obligation whose selected impl requires a static object
// lifetime. Keep each early return ahead of its dependent query.
import {basename} from "node:path";
import {bind,read,print} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {notesFor} from "./type-search";
import {need} from "./traversal-model";

export function staticMismatch(tokens:Row,index?:(()=>RecordIndex)){
  if(!index||!["NiceRegionError","TypeVisitor","ObligationCauseCode","note_and_explain"].every(t=>tokens.includes(t)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,`use rustc_data_structures::fx::FxIndexSet;
    use rustc_errors::{ErrorGuaranteed,MultiSpan};
    use rustc_hir as hir;
    use rustc_hir::intravisit::Visitor;
    use rustc_middle::ty::TypeVisitor;
    use rustc_span::bug;
    use tracing::debug;
    use crate::diagnostics::{DoesNotOutliveStaticFromImpl,ImplicitStaticLifetimeSubdiag,
      IntroducesStaticBecauseUnmetLifetimeReq,MismatchedStaticLifetime,note_and_explain,};
    use crate::error_reporting::infer::nice_region_error::NiceRegionError;
    use crate::infer::{RegionResolutionError,SubregionOrigin,TypeTrace};
    use crate::traits::ObligationCauseCode;`))return;
  need(items.length===1,"static lifetime reporter");
  const ctx=index(),s=ctx.scope;
  const nice=definition(s,"NiceRegionError","struct","rustc_trait_selection::error_reporting::infer::nice_region_error");
  staticInputs(ctx,nice);
  const a=read(items[0].body,`impl<'@a,'@tcx> NiceRegionError<'@a,'@tcx>{
    pub(super) fn @method(&self)->Option<ErrorGuaranteed>{
      let @error=self.error.as_ref()?;
      debug!(@@trace,@error);
      let RegionResolutionError::ConcreteFailure(@origin,@sub,@sup)=@error.clone()else{return None;};
      if !@sub.is_static(){return None;}
      let SubregionOrigin::Subtype(TypeTrace{ref cause,..})=@origin else{return None;};
      let ObligationCauseCode::MatchImpl(@parent,@def)=cause.code()else{return None;};
      let (ObligationCauseCode::WhereClause(_,@binding)|ObligationCauseCode::WhereClauseInExpr(_,@binding,..))=*@parent.code()else{return None;};
      if @binding.is_dummy(){return None;}
      let @multi:MultiSpan=vec![@binding].into();
      let @diag=IntroducesStaticBecauseUnmetLifetimeReq{unmet_requirements:@multi,binding_span,};
      let expl=note_and_explain::RegionExplanation::new(
        self.tcx(),self.generic_param_scope,@sup,Some(@binding),note_and_explain::PrefixKind::Empty,note_and_explain::SuffixKind::Continues,);
      let mut @impl_span=None;
      let mut implicit_static_lifetimes=Vec::new();
      if let Some(@node)=self.tcx().hir_get_if_local(*@def){
        let hir::Node::Item(hir::Item{kind:hir::ItemKind::Impl(hir::Impl{self_ty:@self_ty,..}),..})=@node else{bug!(@@bug);};
        let @ty=self.tcx().type_of(*@def).instantiate_identity().skip_norm_wip();
        let mut @v=super::static_impl_trait::TraitObjectVisitor(FxIndexSet::default());
        @v.visit_ty(@ty);
        let mut @traits=vec![];
        for @id in @v.0{
          let mut @visitor=super::static_impl_trait::HirTraitObjectVisitor(&mut @traits,@id);
          @visitor.visit_ty_unambig(@self_ty);
        }
        if @traits.is_empty(){@impl_span=Some(self.tcx().def_span(*@def));}
        else{
          for @span in &@traits{
            implicit_static_lifetimes.push(ImplicitStaticLifetimeSubdiag::Note{span:*@span});
            implicit_static_lifetimes.push(ImplicitStaticLifetimeSubdiag::Sugg{span:@span.shrink_to_hi()});
          }
        }
      }else{@impl_span=Some(self.tcx().def_span(*@def));}
      let @err=MismatchedStaticLifetime{cause_span:cause.span,unmet_lifetime_reqs:@diag,expl,
        does_not_outlive_static_from_impl:@impl_span.map(|span|DoesNotOutliveStaticFromImpl::Spanned{span})
          .unwrap_or(DoesNotOutliveStaticFromImpl::Unspanned),
        implicit_static_lifetimes,};
      let @reported=self.tcx().dcx().emit_err(@err);
      Some(@reported)
    }
  }`);
  const trace=stringToken(a.trace[0]),bug=stringToken(a.bug[0]);
  need(trace&&trace.split("{:?}").length===2&&!/[{}]/.test(trace.replace("{:?}",""))&&bug&&!/[{}]/.test(bug),"static mismatch messages");
  verifyEvent(s,"debug",[a.trace[0],",",a.error[0]]);
  need(a.binding[0]==="binding_span","binding field shorthand");
  const names="FxIndexSet,ErrorGuaranteed,MultiSpan,hir,bug,debug,DoesNotOutliveStaticFromImpl,ImplicitStaticLifetimeSubdiag,"+
    "IntroducesStaticBecauseUnmetLifetimeReq,MismatchedStaticLifetime,note_and_explain,NiceRegionError,RegionResolutionError,"+
    "SubregionOrigin,ObligationCauseCode,static_impl_trait,Span,TraitSpan,Option,None,Some";
  distinct([...names.split(","),"self","cause","code","binding","expl","implicit_static_lifetimes",...[
    "method","error","origin","sub","sup","parent","def","binding","multi","diag","impl_span","node","self_ty",
    "ty","v","traits","id","visitor","span","err","reported"].map(n=>a[n][0])]);
  const end=tokens.filter(t=>!t.startsWith("//")).length;
  const notes=notesFor(tokens,end-items[0].body.length,end);
  const first=notes.before("let ObligationCauseCode",4);
  const node=notes.before("let hir",8);
  const ty=notes.before("let "+a.ty[0],8);
  const empty=notes.before(a.impl_span[0]+" =",12);
  const traits=notes.before("for "+a.span[0],12);
  const suggestion=notes.before("implicit_static_lifetimes .",16);
  const fallback=notes.before(a.impl_span[0]+" =",8);
  const out=print(a,`export function @method<@tcx>(self:NiceRegionError<@tcx>):Option<ErrorGuaranteed>{
    let @error=self.error;
    if(!@error)return None;
    debug(~0)?.(@error);
    if(@error.tag!==RegionResolutionError.ConcreteFailure)return None;
    let {origin:@origin,sub:@sub,sup:@sup}=@error;
    if(!@sub.is_static())return None;
    if(@origin.tag!==SubregionOrigin.Subtype)return None;
    let {cause}=@origin.trace;
${first}    let code=cause.code();
    if(code.tag!==ObligationCauseCode.MatchImpl)return None;
    let {parent:@parent,impl_def_id:@def}=code;
    let binding=@parent.code();
    if(binding.tag!==ObligationCauseCode.WhereClause&&binding.tag!==ObligationCauseCode.WhereClauseInExpr)return None;
    let {@binding}=binding;
    if(@binding.is_dummy())return None;

${notes.before("let "+a.multi[0],4)}    let @multi:MultiSpan=MultiSpan.from_spans([@binding]);
    let @diag:IntroducesStaticBecauseUnmetLifetimeReq={
        unmet_requirements:@multi,
        @binding,
    };
    let expl=note_and_explain.RegionExplanation.new(
        self.tcx(),self.generic_param_scope,@sup,Some(@binding),
        note_and_explain.PrefixKind.Empty,note_and_explain.SuffixKind.Continues,
    );
    let @impl_span:Option<Span>=None;
    let implicit_static_lifetimes:ImplicitStaticLifetimeSubdiag[]=[];
    let @node=self.tcx().hir_get_if_local(@def);
    if(@node){
${node}        if(@node.tag!==hir.Node.Item||@node.kind.tag!==hir.ItemKind.Impl)bug(~1);
        let {self_ty:@self_ty}=@node.kind;
${ty}        let @ty=self.tcx().type_of(@def).instantiate_identity().skip_norm_wip();
        let @v:static_impl_trait.TraitObjectVisitor=[FxIndexSet.default()];
        static_impl_trait.TypeVisitor.visit_ty(@v,@ty);
        let @traits:TraitSpan[]=[];
        for(let @id of @v[0].iter()){
            let @visitor=new static_impl_trait.HirTraitObjectVisitor(@traits,@id,self.tcx());
            @visitor.visit_ty_unambig(@self_ty);
        }

        if(!@traits.length){
${empty}            @impl_span=Some(self.tcx().def_span(@def));
        }else{
${traits}            for(let @span of @traits){
                implicit_static_lifetimes.push(ImplicitStaticLifetimeSubdiag.Note(@span));
${suggestion}                implicit_static_lifetimes.push(ImplicitStaticLifetimeSubdiag.Sugg(@span.shrink_to_hi()));
            }
        }
    }else{
${fallback}        @impl_span=Some(self.tcx().def_span(@def));
    }
    let @err:MismatchedStaticLifetime={
        message:MismatchedStaticLifetime.message,
        cause_span:cause.span,
        unmet_lifetime_reqs:@diag,
        expl,
        does_not_outlive_static_from_impl:@impl_span!==None
            ?DoesNotOutliveStaticFromImpl.Spanned(@impl_span)
            :DoesNotOutliveStaticFromImpl.Unspanned,
        implicit_static_lifetimes,
    };
    let @reported=self.tcx().dcx().emit_err(@err);
    return Some(@reported);
}`).replace(/\b(origin|sub|sup|parent|impl_def_id|self_ty):\1\b/g,"$1")
    .replace(/~(\d)/g,(_,i)=>JSON.stringify(i==="0"?trace:bug));
  return [...header,`import {${names}} from "./${basename(s.file,".rs")}.api";`,
    "",...items[0].docs,notes.fill(out),...footer,""].join("\n");
}

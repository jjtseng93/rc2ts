import {read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {lintInputs} from "./pattern-lint-inputs";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

// A recursive collector over borrowed columns followed by a configured lint
// or an arm warning. Resolve both symbols before emitting either function.
export function patternLints(t:Row,get:()=>RecordIndex){
  if(!["WitnessPat","PatternColumn","Uncovered","lint_level_spec_at_node"].every(x=>t.includes(x)))return;
  const {header,imports,items,footer}=sections(t),ctx=get();
  need(items.length===2,"collector and lint");
  const use=read(imports,`use rustc_lint_defs::builtin::@code;
    use rustc_span::ErrorGuaranteed; use tracing::instrument;
    use crate::MatchArm;use crate::constructor::Constructor;
    use crate::diagnostics::{NonExhaustiveOmittedPattern,NonExhaustiveOmittedPatternLintOnArm,Uncovered,};
    use crate::pat_column::PatternColumn;use crate::rustc::{RevealedTy,RustcPatCtxt,WitnessPat};`);
  const collect=read(items[0].body,`#[instrument(level="debug",skip(cx),ret)]
    fn @collect<'p,'tcx>(cx:&RustcPatCtxt<'p,'tcx>,column:&PatternColumn<'p,RustcPatCtxt<'p,'tcx>>,)
        ->Result<Vec<WitnessPat<'p,'tcx>>,ErrorGuaranteed>{
      let Some(&ty)=column.head_ty()else{return Ok(Vec::new());};
      let set=column.analyze_ctors(cx,&ty)?;
      if set.present.is_empty(){return Ok(Vec::new());}
      let mut witnesses=Vec::new();
      if cx.is_foreign_non_exhaustive_enum(ty){
        witnesses.extend(set.missing.into_iter()
          .filter(|c|!matches!(c,Constructor::@left|Constructor::@right))
          .map(|missing_ctor|WitnessPat::wild_from_ctor(cx,missing_ctor,ty)),)
      }
      for ctor in set.present{
        let specialized_columns=column.specialize(cx,&ty,&ctor);
        let wild_pat=WitnessPat::wild_from_ctor(cx,ctor,ty);
        for (i,col_i) in specialized_columns.iter().enumerate(){
          let wits_for_col_i=@collect(cx,col_i)?;
          for wit in wits_for_col_i{
            let mut pat=wild_pat.clone();
            pat.fields[i]=wit;
            witnesses.push(pat);
          }
        }
      }
      Ok(witnesses)
    }`,use);
  const lint=read(items[1].body,`pub(crate) fn @entry<'p,'tcx>(
      rcx:&RustcPatCtxt<'p,'tcx>,arms:&[MatchArm<'p,RustcPatCtxt<'p,'tcx>>],
      pat_column:&PatternColumn<'p,RustcPatCtxt<'p,'tcx>>,scrut_ty:RevealedTy<'tcx>,
    )->Result<(),ErrorGuaranteed>{
      if !rcx.tcx.lint_level_spec_at_node(@code,rcx.match_lint_level).is_allow(){
        let witnesses=@collect(rcx,pat_column)?;
        if !witnesses.is_empty(){
          rcx.tcx.emit_node_span_lint(@code,rcx.match_lint_level,rcx.scrut_span,NonExhaustiveOmittedPattern{
            scrut_ty:scrut_ty.inner(),uncovered:Uncovered::new(rcx.scrut_span,rcx,witnesses),
          },);
        }
      }else{
        for arm in arms{
          let level_spec=rcx.tcx.lint_level_spec_at_node(@code,arm.arm_data);
          let level=level_spec.level();
          if level!=rustc_lint_defs::Level::Allow{
            rcx.tcx.dcx().emit_warn(NonExhaustiveOmittedPatternLintOnArm{
              span:arm.pat.data().span,lint_span:level_spec.src.span(),
              suggest_lint_on_match:rcx.whole_match_span.map(|span|span.shrink_to_lo()),
              lint_level:level.as_str(),lint_name:@@label,
            });
          }
        }
      }
      Ok(())
    }`,collect);
  const code=typeName(lint.code[0]),fn=typeName(lint.collect[0]),entry=typeName(lint.entry[0]);
  const label=stringToken(lint.label[0]),a=typeName(lint.left[0]),b=typeName(lint.right[0]);
  for(const v of [a,b]){
    const binding=ctx.scope.variant(["Constructor",v]);
    need(binding?.name==="Constructor"&&binding.owner.id==="rustc_pattern_analysis::constructor"&&
      binding.variant===v&&["NonExhaustive","Hidden","Never","Wildcard","Missing"].includes(v),"unit constructor filter");
  }
  need(label!==undefined,"lint label");
  const api=lintInputs(ctx,code);
  const names=["replace","instrument_ret","impl","checked",code,"ErrorGuaranteed","MatchArm","Constructor","NonExhaustiveOmittedPattern","NonExhaustiveOmittedPatternLintOnArm","Uncovered","PatternColumn","RevealedTy","RustcPatCtxt","WitnessPat","Result","Ok","OkUnit","Err","Vec","rustc_lint_defs"];
  distinct([...names,fn,entry]);
  return [...header,`import {${names.join(", ")}} from "${api}";`,"",
    ...items[0].docs,...items[0].comments,`function ${fn}<p,tcx extends p>(
    cx:RustcPatCtxt<p,tcx>,
    column:PatternColumn<RustcPatCtxt<p,tcx>>,
):Result<Vec<WitnessPat<p,tcx>>,ErrorGuaranteed>{
    return instrument_ret("${fn}",{column},()=>{
        let ty=column.head_ty()
        if(!ty)return Ok(Vec.new())
        let set_=column.analyze_ctors(cx,ty)
        if(!set_.ok)return Err(set_.error)
        let set=set_.value
        checked(set)
        const WitnessPat=impl<RustcPatCtxt<p,tcx>>()
        if(!set.present.length){
            return Ok(Vec.new())
        }
        let witnesses:Vec<WitnessPat<p,tcx>>=Vec.new()
        if(cx.is_foreign_non_exhaustive_enum(ty)){
            for(let missing_ctor of set.missing){
                if(missing_ctor.tag!==Constructor.${a}&&missing_ctor.tag!==Constructor.${b})
                    witnesses.push(WitnessPat.wild_from_ctor(cx,missing_ctor,ty))
            }
        }
        for(let ctor of set.present){
            let specialized_columns=column.specialize(cx,ty,ctor)
            let wild_pat=WitnessPat.wild_from_ctor(cx,ctor,ty)
            let i=-1
            for(let col_i of specialized_columns){
                i++
                let wits_for_col_i=${fn}(cx,col_i)
                if(!wits_for_col_i.ok)return Err(wits_for_col_i.error)
                for(let wit of wits_for_col_i.value){
                    let pat=WitnessPat.clone(wild_pat)
                    replace(pat.fields,i,wit)
                    witnesses.push(pat)
                }
            }
        }
        return Ok(witnesses)
    })
}
`,
    ...items[1].docs,...items[1].comments,`export function ${entry}<p,tcx extends p>(
    rcx:RustcPatCtxt<p,tcx>,
    arms:readonly MatchArm<RustcPatCtxt<p,tcx>>[],
    pat_column:PatternColumn<RustcPatCtxt<p,tcx>>,
    scrut_ty:RevealedTy<tcx>
):Result<void,ErrorGuaranteed>{
    if(!rcx.tcx.lint_level_spec_at_node(${code},rcx.match_lint_level).is_allow()){
        let witnesses=${fn}(rcx,pat_column)
        if(!witnesses.ok)return Err(witnesses.error)
        if(witnesses.value.length){
            rcx.tcx.emit_node_span_lint(
                ${code},
                rcx.match_lint_level,
                rcx.scrut_span,
                {
                    scrut_ty:scrut_ty.inner(),
                    uncovered:Uncovered.new(rcx.scrut_span,rcx,witnesses.value),
                } satisfies NonExhaustiveOmittedPattern<tcx>,
            )
        }
    }else{
        for(let arm of arms){
            let level_spec=rcx.tcx.lint_level_spec_at_node(${code},arm.arm_data)
            let level=level_spec.level()
            if(level.tag!==rustc_lint_defs.Level.Allow){
                rcx.tcx.dcx().emit_warn({
                    span:arm.pat.data().span,
                    lint_span:level_spec.src.span(),
                    suggest_lint_on_match:rcx.whole_match_span?.shrink_to_lo()??null,
                    lint_level:level.as_str(),
                    lint_name:${JSON.stringify(label)},
                } satisfies NonExhaustiveOmittedPatternLintOnArm)
            }
        }
    }
    return OkUnit(undefined)
}`,...footer,""].join("\n");
}

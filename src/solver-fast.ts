// Lower dispatchers and their forwarding wrappers together. Receiver
// calls follow the Rust Deref chain only for InferCtxtLike methods.
import {print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {stalledInputs} from "./solver-stalled";
import {need} from "./traversal-model";

const bound="where D:SolverDelegate<Interner=I>,I:Interner,";
const progress="(@d:&D,@state:Option<&GoalStalledOn>,)->@enum "+bound;
const goal="(@d:&D,goal:Goal<I,I::Predicate>,@span:I::Span,)->Option<GoalEvaluation<I>> "+bound;
const p="(@d: SolverDelegate<I>, @state: Option<GoalStalledOn>): @enum";
const q=`(
    @d: SolverDelegate<I>, goal: Goal<I, I["Predicate"]>, @span: I["Span"]
): Option<GoalEvaluation<I>>`;
export function solverFast(tokens:Row,index:()=>RecordIndex){
  if(!["ComputeGoalFastPathOutcome","SucceededInErased","GoalStalledOnOpaques","RerunDecision","GoalEvaluation"].every(n=>tokens.includes(n)))return;
  const {imports,header,items,footer}=sections(tokens);
  read(imports,`use rustc_type_ir::inherent::*;
    use rustc_type_ir::solve::{
      Certainty,ComputeGoalFastPathOutcome,Goal,GoalStalledOn,GoalStalledOnOpaques,MaybeInfo,SucceededInErased,
    };
    use rustc_type_ir::{InferCtxtLike,Interner};
    use crate::delegate::SolverDelegate;
    use crate::solve::eval_ctxt::{RerunDecision,should_rerun_after_erased_canonicalization};
    use crate::solve::{GoalEvaluation,HasChanged};`);
  const src=stalledInputs(index());
  const out=[...header,`import { Some, None, Option, Tag, payload } from "@rc2ts/snapshot";
import { Certainty, MaybeInfo } from "${src.certainty}";
import { ComputeGoalFastPathOutcome, GoalStalledOnOpaques, SucceededInErased } from "${src.stalled}";
import type { Goal, GoalStalledOn, Interner, SolverDelegate, GoalEvaluation } from "${src.input}";
import { RerunDecision, should_rerun_after_erased_canonicalization } from "${src.decision}";`];
  function next(pattern:string,env:Captures={}){
    const item=items.shift();
    need(item,pattern);
    out.push("",...item.docs,...item.comments);
    return read(item.body,pattern,env);
  }
  const tags=next("#[derive(Debug,Clone,Copy)]pub(super)enum @enum{@wont(MaybeInfo),@may,}");
  distinct([tags.wont[0],tags.may[0]]);
  out.push(print(tags,'export type @enum = {tag:"@wont";data:MaybeInfo} | {tag:"@may"};'));
  const a=next(`#[inline(never)]pub(super)fn @outer<D,I>${progress}{@inner(@d,@state)}`,tags);
  out.push(print(a,`export function @outer<I extends Interner>${p} {
    return @inner(@d, @state)
}`));
  const b=next(`#[inline(always)]pub(super)fn @inner<D,I>${progress}{
    use @enum::*;
    if @d.disable_trait_solver_fast_paths(){return @may;}
    let Some(&GoalStalledOn{ref opaques,ref stalled_vars,ref sub_roots,stalled_maybe_info})=@state else{return @may;};
    if stalled_vars.iter().any(|@value|@d.ty_or_const_infer_var_changed(*@value)){return @may;}
    if sub_roots.iter().any(|&@vid|!@d.is_sub_unification_table_root_var(@vid)){return @may;}
    match opaques{
      GoalStalledOnOpaques::No=>{}
      &GoalStalledOnOpaques::Yes{num_opaques_in_storage,ref previously_succeeded_in_erased,}=>{
        if @d.opaque_types_storage_num_entries().needs_reevaluation(num_opaques_in_storage){
          let mut @valid=false;
          if let &SucceededInErased::Yes{accessed_opaques}=previously_succeeded_in_erased{
            match should_rerun_after_erased_canonicalization(
              accessed_opaques,@d.typing_mode_raw(),&@d.clone_opaque_types_lookup_table(),
            ){
              RerunDecision::Yes=>{}
              RerunDecision::EagerlyPropagateToParent=>{unreachable!(@@message)}
              RerunDecision::No=>{@valid=true;}
            }
          }
          if !@valid{return @may;}
        }
      }
    }
    @wont(stalled_maybe_info)
  }`,{...tags,inner:a.inner});
  const message=stringToken(b.message[0]);
  need(message!==undefined&&!message.includes("{"),"unreachable message");
  distinct([b.d[0],b.state[0],b.may[0],b.valid[0],"opaques","stalled_vars","sub_roots","stalled_maybe_info"]);
  out.push(print(b,`export function @inner<I extends Interner>${p} {
    const @may = new Tag("@may", null, null);
    if (@d.deref().disable_trait_solver_fast_paths()) {
        return @may;
    }
    if (@state === None) return @may;
    let { opaques, stalled_vars, sub_roots, stalled_maybe_info } = @state;
    if (stalled_vars.iter().some(@value => @d.deref().ty_or_const_infer_var_changed(@value))) {
        return @may;
    }
    if (sub_roots.iter().some(@vid => !@d.deref().is_sub_unification_table_root_var(@vid))) {
        return @may;
    }
    switch (opaques.tag) {
        case GoalStalledOnOpaques.No: break;
        case GoalStalledOnOpaques.Yes: {
            let { num_opaques_in_storage, previously_succeeded_in_erased } = payload(opaques);
            if (@d.deref().opaque_types_storage_num_entries().needs_reevaluation(num_opaques_in_storage)) {
                let @valid = false;
                if (previously_succeeded_in_erased.tag === SucceededInErased.Yes) {
                    let { accessed_opaques } = payload(previously_succeeded_in_erased);
                    switch (should_rerun_after_erased_canonicalization(
                        accessed_opaques,
                        @d.deref().typing_mode_raw(),
                        @d.deref().clone_opaque_types_lookup_table()
                    )) {
                        case RerunDecision.Yes: break;
                        case RerunDecision.EagerlyPropagateToParent:
                            throw Error(${JSON.stringify(message)})
                        case RerunDecision.No:
                            @valid = true;
                    }
                }
                if (!@valid) {
                    return @may;
                }
            }
        }
    }
    return new Tag("@wont", stalled_maybe_info, null)
}`));
  const c=next(`#[cold]#[inline(never)]pub(super)fn @cold<D,I>${goal}{@compute(@d,goal,@span)}`);
  out.push(print(c,`export function @cold<I extends Interner>${q} {
    return @compute(@d, goal, @span)
}`));
  const d=next(`pub fn @compute<D,I>${goal}{
    if @d.disable_trait_solver_fast_paths(){return None;}
    match @d.compute_goal_fast_path(goal,@span){
      ComputeGoalFastPathOutcome::NoFastPath=>None,
      ComputeGoalFastPathOutcome::TriviallyHolds=>Some(GoalEvaluation{
        goal,certainty:Certainty::Yes,has_changed:HasChanged::No,stalled_on:None,
      }),
      ComputeGoalFastPathOutcome::TriviallyStalled{stalled_on}=>Some(GoalEvaluation{
        goal,certainty:Certainty::AMBIGUOUS,has_changed:HasChanged::No,stalled_on:Some(stalled_on),
      }),
    }
  }`,{compute:c.compute});
  distinct([a.outer[0],a.inner[0],c.cold[0],d.compute[0],tags.enum[0]]);
  distinct([d.d[0],d.span[0],"goal","result"]);
  out.push(print(d,`export function @compute<I extends Interner>${q} {
    if (@d.deref().disable_trait_solver_fast_paths()) {
        return None;
    }
    let result = @d.compute_goal_fast_path(goal, @span)
    switch (result.tag) {
        case ComputeGoalFastPathOutcome.NoFastPath: return None;
        case ComputeGoalFastPathOutcome.TriviallyHolds: return Some({
            goal, certainty:{tag:"Yes"}, has_changed:"No", stalled_on:None
        })
        case ComputeGoalFastPathOutcome.TriviallyStalled: return Some({
            goal, certainty:Certainty.AMBIGUOUS, has_changed:"No", stalled_on:Some(payload(result).stalled_on)
        })
    }
}`));
  need(!items.length,"unexpected solver dispatcher");
  return [...out,...footer].join("\n").trimEnd()+"\n";
}

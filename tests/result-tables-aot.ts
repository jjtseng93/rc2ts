import {SelectionCandidate as Candidate, EvaluationResult as Eval, EvaluationResultImpl as test,
  FromErrorGuaranteedForOverflowError as Input, FromOverflowErrorForSelectionError as Output,
  OverflowError} from "../output/rustc_middle/src/traits/select";
import {AliasBoundKind} from "../output/rustc_type_ir/src/solve/mod.AliasBoundKind.enum";

export function verify(){
  let ok=0,modulo=0,may=0,stack=0;
  for(let i=Eval.EvaluatedToOk;i<=Eval.EvaluatedToErr;i++){
    if(test.must_apply_considering_regions(i))ok+=1<<i;
    if(test.must_apply_modulo_regions(i))modulo+=1<<i;
    if(test.may_apply(i))may+=1<<i;
    if(test.is_stack_dependent(i))stack+=1<<i;
  }
  if(ok!==1||modulo!==3||may!==31||stack!==16)throw Error("predicate order");
  const err={} as Parameters<typeof Input.from>[0],inner=Input.from(err);
  if(inner.tag===OverflowError.Canonical.tag||inner.tag!==0||inner.cause!==err)throw Error("wrapped diagnostic");
  const wrapped=Output.from(inner),canon=Output.from(OverflowError.Canonical);
  if(wrapped.tag!==4||wrapped.nested.tag===OverflowError.Canonical.tag||wrapped.nested.cause!==err||
     canon.tag!==4||canon.nested.tag!==OverflowError.Canonical.tag)throw Error("nested error");
  const p=Candidate.ProjectionCandidate({idx:42,kind:AliasBoundKind.NonSelfBounds});
  const c=Candidate.ClosureCandidate({is_const:true});
  const d={} as Parameters<typeof Candidate.ImplCandidate>[0];
  const clause={} as Parameters<typeof Candidate.ParamCandidate>[0];
  if(p.tag!==6||p.v0.idx!==42||p.v0.kind!==AliasBoundKind.NonSelfBounds||!c.v0.is_const||
    Candidate.ImplCandidate(d).v0!==d||Candidate.ParamCandidate(clause).v0!==clause||
    Candidate.ObjectCandidate(17).v0!==17||Candidate.TraitUpcastingUnsizeCandidate(19).v0!==19||
    Number(Candidate.TryAsDynCandidate)!==21)throw Error("candidate payload");
}
if(import.meta.main)verify();

import { Goal, Candidate, SelectionError, to_selection, ControlFlow, Ok, Err, Obligation, EvalCtxt } from "../../../../src/solver";

export function select_in_new_trait_solver(self: EvalCtxt, obligation: Obligation) {
    return self.visit_proof_tree(
        Goal.new(self.tcx, obligation.param_env, obligation.predicate),
        new Select(obligation.cause.span),
    ).break_value().unwrap();
}

export class Select {
    constructor(public span: string) {}
    visit_goal(goal: Goal) {
        let self = this;
        let candidates = goal.candidates();
        candidates.retain(cand => cand.result().is_ok());
        if (candidates.is_empty()) {
            return ControlFlow.Break(Err(SelectionError.Unimplemented(self.span, goal)));
        }
        if (candidates.len() === 1) {
            return ControlFlow.Break(Ok(to_selection(self.span, candidates.into_iter().next().unwrap())));
        }
        let i = 0;
        while (i < candidates.len()) {
            let should_drop_i = false;
            for (let j=0; j<candidates.len(); j++) {
                if (i !== j && candidate_should_be_dropped_in_favor_of(candidates.get(i), candidates.get(j))) should_drop_i = true;
            }
            if (should_drop_i) {
                candidates.swap_remove(i);
            } else {
                i += 1;
                if (i > 1) return ControlFlow.Break(Ok(null));
            }
        }
        return ControlFlow.Break(Ok(to_selection(self.span, candidates.into_iter().next().unwrap())));
    }
}

function candidate_should_be_dropped_in_favor_of(victim: Candidate, other: Candidate) {
    let victim_def_id = victim.kind();
    let other_def_id = other.kind();
    if (victim_def_id !== other_def_id) {
        return victim.goal().infcx().tcx.specializes(other_def_id, victim_def_id);
    }
    return false;
}

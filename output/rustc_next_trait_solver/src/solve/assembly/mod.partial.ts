import { EvalCtxt, Goal, Candidate, DeepRejectCtxt, G, Certainty } from "../../../../../src/solver";

export function assemble_impl_candidates(self: EvalCtxt, goal: Goal, candidates: Candidate[]) {
    let cx = self.cx();
    let goal_trait_ref = goal.predicate.trait_ref(cx);
    cx.for_each_impl_reject_via_simplified_and_ground_self_ty(
        goal_trait_ref, impl_def_id => {
            let impl_trait_ref = cx.impl_trait_ref(impl_def_id);
            if (!DeepRejectCtxt.relate_rigid_infer(cx)
                .args_may_unify(goal_trait_ref.args, impl_trait_ref.skip_binder().args)) {
                return;
            }
            if (cx.impl_is_default(impl_def_id)) return;
            let candidate = G.consider_impl_candidate(self, goal, goal_trait_ref, impl_def_id, ecx => {
                return ecx.evaluate_added_goals_and_make_canonical_response(Certainty.Yes);
            });
            if (candidate) candidates.push(candidate);
        },
    );
}

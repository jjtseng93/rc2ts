import { Ty, DUMMY_SP, bool } from "../../../src/typeck";
import { FnCtxt as Base } from "./expr.partial";

export class FnCtxt<tcx = unknown> extends Base<tcx> {
    type_inference_fallback() {
        let self = this;
        self.select_obligations_where_possible();
        let fallback_occurred = self.fallback_types();
        if (fallback_occurred) {
            self.select_obligations_where_possible();
        }
    }

    fallback_types(): bool {
        let self = this;
        let {unresolved_ty, unresolved_int, unresolved_float} = self.unresolved_root_variables();
        if (!unresolved_ty.length && !unresolved_int.length && !unresolved_float.length) {
            return false;
        }
        let fallback_occurred = !!unresolved_int.length || !!unresolved_float.length;
        for (let vid of unresolved_int) {
            self.demand_eqtype(DUMMY_SP, Ty.new_int_var(self.tcx, vid), self.tcx.types.i32);
        }
        for (let vid of unresolved_float) {
            let fallback = self.tcx.types.f64;
            let span = self.float_var_origin(vid).span;
            self.demand_eqtype(span, Ty.new_float_var(self.tcx, vid), fallback);
        }
        return fallback_occurred;
    }

}

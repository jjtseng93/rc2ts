import { LocalDefId, TyCtxt, Thir, BodyTy, Result, Ok, Steal, ErrorGuaranteed, ExprId, TypeckResults, hir, Box, Option, Pat, None } from "../../../../../src/thir-cx";

import { ThirBuildCx as Base } from "./expr.partial";
import { PatCtxt } from "../pattern/mod.partial";

export function thir_body<tcx>(tcx: TyCtxt<tcx>, owner_def: LocalDefId): Result<{thir: Steal<Thir<tcx>>, expr: ExprId}, ErrorGuaranteed> {
    let body = tcx.hir_body_owned_by(owner_def);
    let cx: ThirBuildCx<tcx> = ThirBuildCx.new(tcx, owner_def);
    let expr = cx.mirror_expr(body.value);
    return Ok({ thir: tcx.alloc_steal_thir(cx.thir), expr });
}

export class ThirBuildCx<tcx> extends Base<tcx> {
    constructor(tcx: TyCtxt<tcx>, thir: Thir<tcx>, typeck_results: TypeckResults) {
        super(tcx, thir, typeck_results);
    }
    static new<tcx>(tcx: TyCtxt<tcx>, def: LocalDefId) {
        let typeck_results = tcx.typeck(def);
        let body_type: BodyTy<tcx> = { tag:"Fn", data:typeck_results.liberated_fn_sigs() };
        return new ThirBuildCx(tcx, Thir.new(body_type), typeck_results);
    }

    pattern_from_hir(pat: hir.Pat<tcx>): Box<Pat<tcx>> {
        return this.pattern_from_hir_with_annotation(pat, None);
    }

    pattern_from_hir_with_annotation(pat: hir.Pat<tcx>, let_stmt_type: Option<hir.Ty<tcx>>): Box<Pat<tcx>> {
        let self = this;
        return PatCtxt.pat_from_hir(self, self.tcx, self.typeck_results, pat, let_stmt_type);
    }
}

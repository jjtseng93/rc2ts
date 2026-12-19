import { OutsideGuard, LintLevel, BlockAnd, BasicBlock, ExprId, Place, PlaceBuilder, Mutability, unpack } from "../../../../../src/mir-builder";
import { Builder as Base } from "./as_operand.partial";

export abstract class Builder<tcx> extends Base<tcx> {
    as_place(block: BasicBlock, expr_id: ExprId): BlockAnd<Place<tcx>> {
        let self = this;
        let place_builder = unpack(b => block = b, self.as_place_builder(block, expr_id));
        if (!(place_builder instanceof PlaceBuilder)) throw Error();
        return BlockAnd.and(block, place_builder.to_place(self));
    }

    as_place_builder(block: BasicBlock, expr_id: ExprId): BlockAnd<PlaceBuilder<tcx>> {
        let self = this;
        return self.expr_as_place(block, expr_id, Mutability.Mut, null);
    }

    as_read_only_place(block: BasicBlock, expr_id: ExprId): BlockAnd<Place<tcx>> {
        let self = this;
        let place_builder = unpack(b => block = b, self.as_read_only_place_builder(block, expr_id));
        return BlockAnd.and(block, place_builder.to_place(self));
    }

    as_read_only_place_builder(block: BasicBlock, expr_id: ExprId): BlockAnd<PlaceBuilder<tcx>> {
        let self = this;
        return self.expr_as_place(block, expr_id, Mutability.Not, null);
    }

    expr_as_place(block: BasicBlock, expr_id: ExprId, mutability: Mutability, fake_borrow_temps: null): BlockAnd<PlaceBuilder<tcx>> {
        let self = this;
        let expr = self.thir.exprs.get(expr_id);
        let expr_span = expr.span;
        let source_info = this.source_info(expr_span);
        switch (expr.kind.tag) {
            case "Scope": {
                let {region_scope, hir_id, value} = expr.kind;
                return this.in_place_scope({region_scope, source_info}, LintLevel.Explicit(hir_id), () => {
                    this.push_coverage_point_for_expr(block, source_info, hir_id);
                    return this.expr_as_place(block, value, mutability, fake_borrow_temps);
                });
            }
            case "VarRef": {
                let index = this.var_local_id(expr.kind.id, OutsideGuard);
                let place_builder = PlaceBuilder.from(index);
                return BlockAnd.and(block, place_builder);
            }
            default: throw SyntaxError("expected place");
        }
    }

}

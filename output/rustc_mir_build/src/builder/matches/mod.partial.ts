import { BindingMode, Span, OutsideGuard, LintLevel, BlockAnd, BasicBlock, ExprId, Pat, PatBinding, SourceScope, SourceInfo, Place, Statement, StatementKind, ScheduleDrops, LocalVarId, Mutability, unpack, Operand, if_, LowerIfCondArgs } from "../../../../../src/mir-builder";
import { Builder as Base } from "../expr/stmt.partial";

export abstract class Builder<tcx> extends Base<tcx> {
    lower_if_condition(block: BasicBlock, expr_id: ExprId, args: LowerIfCondArgs): [BasicBlock, BasicBlock] {
        let self = this;
        let expr = this.thir.exprs.get(expr_id);
        let expr_span = expr.span;
        if (expr.kind.tag === "Scope") {
            let {region_scope, hir_id, value} = expr.kind;
            let source_info = this.source_info(expr_span);
            return this.in_condition_scope({region_scope, source_info}, LintLevel.Explicit(hir_id), () => {
                this.push_coverage_point_for_expr(block, source_info, hir_id);
                return this.lower_if_condition(block, value, args);
            });
        }
        let temp_scope = args.temp_scope_override ?? this.local_scope();
        let mutability = Mutability.Mut;
        let result = this.as_temp(
            block, {temp_lifetime: temp_scope, backwards_incompatible: null}, expr_id, mutability,
        );
        block = result.block;
        let place = result.value;
        let operand = Operand.Move(Place.from(place));
        let true_block = this.cfg.start_new_block();
        let false_block = this.cfg.start_new_block();
        let term = if_(operand, true_block, false_block);
        let source_info = this.source_info(expr_span);
        this.cfg.terminate(block, source_info, term);
        return [true_block, false_block];
    }

    expr_into_pattern(block: BasicBlock, irrefutable_pat: Pat<tcx>, initializer_id: ExprId): BlockAnd<void> {
        let self = this;
        if (irrefutable_pat.kind instanceof PatBinding) {
            let variable = irrefutable_pat.kind.var;
            let place = self.storage_live_binding(
                block, variable, irrefutable_pat.span, false, OutsideGuard, ScheduleDrops.Yes,
            );
            block = self.expr_into_dest(place, block, initializer_id).block;
            self.schedule_drop_for_binding(variable, irrefutable_pat.span, OutsideGuard);
            return BlockAnd.unit(block);
        }
        let place_builder = unpack(b => block = b, self.lower_scrutinee(block, initializer_id));
        return self.place_into_pattern(block, irrefutable_pat, place_builder, true);
    }

    declare_bindings(visibility_scope: SourceScope, scope_span: Span, pattern: Pat<tcx>, guard: null, opt_match_place: [null, Span] | null) {
        let self = this;
        self.visit_primary_bindings_special(pattern, (name, mode, variable, span, ty) => {
            let saved_scope = this.source_scope;
            let vis_scope = visibility_scope ?? this.new_source_scope(scope_span, LintLevel.Inherited);
            let source_info = {span, scope: this.source_scope};
            this.declare_binding(source_info, vis_scope, name, mode, variable, ty, opt_match_place, pattern.span);
            this.source_scope = saved_scope;
        });
        return visibility_scope;
    }

    storage_live_binding(block: BasicBlock, variable: LocalVarId, span: Span, is_shorthand: boolean, for_guard: number, schedule_drop: ScheduleDrops): Place<tcx> {
        let self = this;
        let local_id = self.var_local_id(variable, for_guard);
        let source_info = self.source_info(span);
        self.cfg.push(block, Statement.new(source_info, StatementKind.StorageLive(local_id)));
        let region_scope = self.variable_scopes.get(variable.local_id.index());
        if (region_scope && schedule_drop === ScheduleDrops.Yes) {
            self.schedule_drop_storage(span, region_scope, local_id);
        }
        return Place.from(local_id);
    }

    schedule_drop_for_binding(variable: LocalVarId, span: Span, for_guard: number) {
        let self = this;
        let local_id = self.var_local_id(variable, for_guard);
        let region_scope = self.variable_scopes.get(variable.local_id.index());
        if (region_scope) {
            self.schedule_drop_value(span, region_scope, local_id);
        }
    }

    visit_primary_bindings(pattern: Pat<tcx>, f: (node: LocalVarId, span: Span) => void) {
        let self = this;
        if (pattern.kind instanceof PatBinding && pattern.kind.is_primary) {
            f(pattern.kind.var, pattern.span);
        }
    }

    visit_primary_bindings_special(pattern: Pat<tcx>, f: (name: string, mode: BindingMode, id: LocalVarId, span: Span, ty: string) => void) {
        let self = this;
        if (pattern.kind instanceof PatBinding) {
            let {name, mode, ty, is_primary} = pattern.kind;
            if (is_primary) {
                f(name, mode, pattern.kind.var, pattern.span, ty);
            }
        }
    }

    declare_binding(source_info: SourceInfo, visibility_scope: SourceScope, name: string, mode: BindingMode, var_id: LocalVarId, var_ty: string, opt_match_place: [null, Span] | null, pat_span: Span) {
        let self = this;
        let debug_source_info = {span: source_info.span, scope: visibility_scope};
        let local = {mutability: mode, ty: var_ty, source_info};
        let for_arm_body = self.local_decls.push(local.ty) - 1;
        self.var_debug_info.push({
            name, source_info: debug_source_info, value: Place.from(for_arm_body), mode: local.mutability,
        });
        self.var_indices.set(var_id.local_id.index(), for_arm_body);
        self.variable_scopes.set(var_id.local_id.index(), self.scopes.remainder());
    }

}

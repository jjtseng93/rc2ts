import { HirId, region, Span, BlockAnd, BuilderBase, BasicBlock, SourceInfo, SourceScope, LintLevel, Local, DropKind, ValueScope, Operand, AssertMessage, bool, TerminatorKind } from "../../../../src/mir-builder";

export abstract class Builder<tcx> extends BuilderBase<tcx> {
    push_scope(region_scope: region.Scope) {
        let self = this;
        self.scopes.push_scope(region_scope, self.source_scope);
    }

    pop_scope(region_scope: region.Scope, block: BasicBlock): BlockAnd<void> {
        let self = this;
        block = self.leave_top_scope(block);
        self.scopes.pop_scope(region_scope);
        return BlockAnd.unit(block);
    }

    new_source_scope(span: Span, lint_level: LintLevel): SourceScope {
        let self = this;
        let parent = self.source_scope;
        let scope_local_data = {
            lint_root: lint_level ?? self.source_scopes.at(parent)!.local_data.lint_root,
        };
        return self.source_scopes.push({
            span, parent_scope: parent, inlined: null, inlined_parent_scope: null, local_data: scope_local_data,
        }) - 1;
    }

    source_info(span: Span): SourceInfo {
        let self = this;
        return { span, scope: self.source_scope };
    }

    local_scope(): region.Scope | null {
        let self = this;
        return self.scopes.topmost();
    }

    schedule_drop_storage(span: Span, region_scope: region.Scope, local: Local) {
        let self = this;
        self.schedule_drop(span, region_scope, local, DropKind.Storage);
    }

    schedule_drop_value(span: Span, region_scope: region.Scope, local: Local) {
        let self = this;
        self.schedule_drop(span, region_scope, local, DropKind.Value);
    }

    assert(block: BasicBlock, cond: Operand<tcx>, expected: bool, msg: AssertMessage<tcx>, span: Span): BasicBlock {
        let self = this;
        let source_info = self.source_info(span);
        let success_block = self.cfg.start_new_block();
        self.cfg.terminate(block, source_info, TerminatorKind.Assert({
            cond, expected, msg, target: success_block, unwind: {tag: "Continue"},
        }));
        self.diverge_from(block);
        return success_block;
    }

}

export function record_operands_moved<T>(scope: ValueScope<T>, locals_moved: T[]) {
    for (let local of locals_moved) {
        if (scope.drops.some(drop => Object.is(drop.local, local) && drop.kind == DropKind.Value)) {
            scope.moved_locals.add(local);
        }
    }
}

export function build_scope_drops<T>(scope: ValueScope<T>) {
    let result: T[] = [];
    for (let drop_data of scope.drops.toReversed()) {
        let local = drop_data.local;
        if (drop_data.kind === DropKind.Value) {
            if (scope.moved_locals.has(local)) continue;
            result.push(local);
        }
    }
    return result;
}

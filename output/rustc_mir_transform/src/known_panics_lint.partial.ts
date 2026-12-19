import { Constant, Move, Copy, LocalPlace, MirFields, ImmTy, InterpCx, TyCtxt, IndexVec, DenseBitSet, PlaceContext, Visitor, ConstInt, AssertLintKind, PlaceVisitor, Body, BasicBlock, BasicBlockData, Statement, Terminator, Place, Local, Location, Operand, ConstOperand, Rvalue, AssertMessage, BinOp, UnOp, Value, AssertKind, SourceInfo, START_BLOCK, Option, None, bool, operand_ty, successors, wrapping_to_overflowing, is_overflowing } from "../../../src/known-panics";

export class KnownPanicsLint<tcx> {
    run_lint(tcx: TyCtxt<tcx>, body: Body<tcx>) {
        let linter = new ConstPropagator(body, tcx);
        linter.visit_body(body);
    }

}

export class ConstPropagator<tcx> extends Visitor<tcx> {
    ecx: InterpCx;
    tcx: TyCtxt<tcx>;
    worklist: BasicBlock[];
    visited_blocks: DenseBitSet<BasicBlock>;
    locals: IndexVec<Local, Value>;
    body: Body<tcx>;
    written_only_inside_own_block_locals: DenseBitSet<Local>;
    can_const_prop: IndexVec<Local, ConstPropMode>;

    constructor(body: Body<tcx>, tcx: TyCtxt<tcx>) {
        super();
        let can_const_prop = CanConstProp.check(tcx, body);
        let ecx = new InterpCx();
        this.ecx = ecx;
        this.tcx = tcx;
        this.worklist = [START_BLOCK];
        this.visited_blocks = DenseBitSet.new_empty(body.basic_blocks.raw.length);
        this.locals = IndexVec.from_elem_n(Value.Uninit, body.local_decls.length);
        this.body = body;
        this.can_const_prop = can_const_prop;
        this.written_only_inside_own_block_locals = new DenseBitSet();
    }

    local_decls() {
        let self = this;
        return self.body.local_decls;
    }

    get_const(place: Place<tcx>): Value {
        let self = this;
        if (!(place instanceof LocalPlace)) throw TypeError();
        return self.locals.get(place.local).project(place.projection);
    }

    remove_const(local: Local) {
        let self = this;
        self.locals.set(local, Value.Uninit);
        self.written_only_inside_own_block_locals.remove(local);
    }

    access_mut(place: Place<tcx>): Option<Local> {
        let self = this;
        switch (self.can_const_prop.get(place.local)) {
            case ConstPropMode.NoPropagation: return None;
            case ConstPropMode.OnlyInsideOwnBlock: {
                self.written_only_inside_own_block_locals.insert(place.local);
                break;
            }
            case ConstPropMode.FullConstProp: break;
        }
        return place.projection.length ? None : place.local;
    }

    lint_root(source_info: SourceInfo) {
        let self = this;
        return source_info.scope.lint_root(self.body.source_scopes);
    }

    eval_constant(c: ConstOperand<tcx>): Option<ImmTy> {
        let self = this;
        let val = self.tcx.try_normalize_erasing_regions(c.const_);
        if (!val) return None;
        return self.ecx.eval_mir_constant(val, c.span, None);
    }

    eval_place(place: Place<tcx>): Option<ImmTy> {
        let self = this;
        let value = self.get_const(place);
        switch (value.tag) {
            case "Immediate": return value.imm;
            case "Aggregate": return None;
            case "Uninit": return None;
        }
    }

    eval_operand(op: Operand<tcx>): Option<ImmTy> {
        let self = this;
        if (op instanceof Constant) return self.eval_constant(op.data);
        if (op instanceof Move) return self.eval_place(op.data);
        if (op instanceof Copy) return self.eval_place(op.data);
        return None;
    }

    report_assert_as_lint(location: Location, lint_kind: AssertLintKind, assert_kind: AssertKind) {
        let self = this;
        let source_info = self.body.source_info(location);
        let lint_root = self.lint_root(source_info);
        if (lint_root) {
            let span = source_info.span;
            self.tcx.emit_node_span_lint(
                lint_kind, lint_root, span, {span, assert_kind, lint_kind},
            );
        }
    }

    check_unary_op(op: UnOp, operand: Operand<tcx>, location: Location) {
        let self = this;
        let arg = self.eval_operand(operand);
        if (arg && op === UnOp.Neg && arg.layout.ty.integer()) {
            let overflow = self.ecx.binary_op(BinOp.SubWithOverflow, ImmTy.from_int(0n, arg.layout), arg)?.overflow;
            if (overflow) {
                self.report_assert_as_lint(
                    location, AssertLintKind.ArithmeticOverflow,
                    AssertKind.OverflowNeg(arg.to_const_int()),
                );
            }
        }
    }

    check_binary_op(op: BinOp, left: Operand<tcx>, right: Operand<tcx>, location: Location) {
        let self = this;
        let r = self.eval_operand(right);
        let l = self.eval_operand(left);
        if (op === BinOp.Shr || op === BinOp.Shl) {
            if (!r) return;
            let left_ty = operand_ty(left, self.local_decls());
            let left_size = self.ecx.layout_of(left_ty).size;
            let right_size = r.layout.size;
            let r_bits = r.to_scalar().to_bits(right_size);
            if (r_bits >= BigInt(left_size.bits())) {
                let panic = AssertKind.Overflow(op, "1", r.to_const_int());
                self.report_assert_as_lint(location, AssertLintKind.ArithmeticOverflow, panic);
            }
        }
        op = wrapping_to_overflowing(op) ?? op;
        if (l && r && l.layout.ty.integer() && is_overflowing(op) &&
            self.ecx.binary_op(op, l, r)?.overflow) {
            self.report_assert_as_lint(
                location, AssertLintKind.ArithmeticOverflow,
                AssertKind.Overflow(op, l.to_const_int(), r.to_const_int()),
            );
        }
    }

    check_rvalue(rvalue: Rvalue<tcx>, location: Location) {
        let self = this;
        switch (rvalue.tag) {
            case "UnaryOp": {
                let {op, operand: arg} = rvalue;
                self.check_unary_op(op, arg, location);
                break;
            }
            case "BinaryOp": {
                let {op, operands: [left, right]} = rvalue;
                self.check_binary_op(op, left, right, location);
            }
        }
    }

    check_assertion(expected: bool, msg: AssertMessage<tcx>, cond: Operand<tcx>, location: Location) {
        let self = this;
        let value = self.eval_operand(cond);
        if (!value) return;
        let value_const = self.ecx.read_scalar(value).to_bool();
        if (expected !== value_const) {
            if (cond.tag !== "Constant") self.remove_const(cond.data.local);
            let eval_to_int = (op: Operand<tcx>): ConstInt => {
                let value = self.eval_operand(op);
                return self.ecx.read_immediate(value)?.to_const_int() ?? "_";
            };
            let kind: AssertKind;
            switch (msg.tag) {
                case "DivisionByZero": kind = AssertKind.DivisionByZero(eval_to_int(msg.data)); break;
                case "RemainderByZero": kind = AssertKind.RemainderByZero(eval_to_int(msg.data)); break;
                case "Overflow": {
                    let {op, lhs, rhs} = msg;
                    if (op !== BinOp.Div && op !== BinOp.Rem) return;
                    kind = AssertKind.Overflow(op, eval_to_int(lhs), eval_to_int(rhs));
                    break;
                }
                case "OverflowNeg": return;
            }
            self.report_assert_as_lint(location, AssertLintKind.UnconditionalPanic, kind);
        }
    }

    ensure_not_propagated(local: Local) {
        let self = this;
        if (self.tcx.debug_assertions) {
            let val = self.get_const(Place.from(local));
            if (val !== Value.Uninit) throw Error("failed to remove values for " + local + ", value=" + val.tag);
        }
    }

    eval_rvalue(rvalue: Rvalue<tcx>, dest: Place<tcx>): bool {
        let self = this;
        if (dest.projection.length) return false;
        let out: Value;
        switch (rvalue.tag) {
            case "Use": {
                out = Value.Immediate(self.eval_operand(rvalue.operand));
                break;
            }
            case "BinaryOp": {
                let {op: bin_op, operands: [lhs, rhs]} = rvalue;
                let left = self.eval_operand(lhs);
                let right = self.eval_operand(rhs);
                if (!left || !right) return false;
                let val = self.ecx.binary_op(bin_op, left, right);
                if (!val) return false;
                if (val.overflow !== null) {
                    let [value, overflow] = val.to_pair();
                    out = Value.Aggregate({variant: 0, fields: [Value.Immediate(value), Value.Immediate(overflow)]});
                } else {
                    out = Value.Immediate(val);
                }
                break;
            }
            case "UnaryOp": {
                let {op: un_op, operand: arg} = rvalue;
                let operand = self.eval_operand(arg);
                if (!operand) return false;
                let val = self.ecx.unary_op(un_op, operand);
                out = Value.Immediate(val);
                break;
            }
            case "Aggregate": {
                let {operands: fields} = rvalue;
                if (!(fields instanceof MirFields)) throw TypeError();
                out = Value.Aggregate({
                    fields: fields.raw.map(field => Value.Immediate(self.eval_operand(field))),
                    variant: 0,
                });
                break;
            }
            case "Cast": {
                let value = self.eval_operand(rvalue.operand);
                if (!value) return false;
                let to = self.ecx.layout_of(rvalue.ty);
                let res = self.ecx.int_to_int_or_float(value, to);
                out = Value.Immediate(res);
                break;
            }
        }
        let local = self.access_mut(dest);
        if (local === None) return false;
        self.locals.set(local, out);
        return true;
    }

    visit_body(body: Body<tcx>) {
        let self = this;
        while (self.worklist.length) {
            let bb = self.worklist.pop()!;
            if (!self.visited_blocks.insert(bb)) continue;
            let data = body.basic_blocks.get(bb);
            self.visit_basic_block_data(bb, data);
        }
    }

    visit_operand(operand: Operand<tcx>, location: Location) {
        let self = this;
        self.super_operand(operand, location);
    }

    visit_const_operand(constant: ConstOperand<tcx>, location: Location) {
        let self = this;
        self.eval_constant(constant);
    }

    visit_assign(place: Place<tcx>, rvalue: Rvalue<tcx>, location: Location) {
        let self = this;
        self.super_assign(place, rvalue, location);
        self.check_rvalue(rvalue, location);
        switch (self.can_const_prop.get(place.local)) {
            case ConstPropMode.NoPropagation: return self.ensure_not_propagated(place.local);
            case ConstPropMode.OnlyInsideOwnBlock:
            case ConstPropMode.FullConstProp: {
                if (!self.eval_rvalue(rvalue, place)) {
                    self.remove_const(place.local);
                }
            }
        }
    }

    visit_statement(statement: Statement<tcx>, location: Location) {
        let self = this;
        self.super_statement(statement, location);
        switch (statement.kind.tag) {
            case "StorageLive": self.remove_const(Number(statement.kind.data)); break;
            case "StorageDead": self.remove_const(Number(statement.kind.data)); break;
        }
    }

    visit_terminator(terminator: Terminator<tcx>, location: Location) {
        let self = this;
        self.super_terminator(terminator, location);
        switch (terminator.kind.tag) {
            case "Assert": {
                let {expected, msg, cond} = terminator.kind;
                self.check_assertion(expected, msg, cond, location);
                break;
            }
            case "SwitchInt": {
                let {discr, targets} = terminator.kind;
                let value = self.eval_operand(discr);
                if (value) {
                    let value_const = self.ecx.read_scalar(value);
                    let constant = value_const.to_bits(value.layout.size);
                    let target = targets.target_for_value(constant);
                    self.worklist.push(target);
                    return;
                }
            }
        }
        for (let target of successors(terminator)) self.worklist.push(target);
    }

    visit_basic_block_data(block: BasicBlock, data: BasicBlockData<tcx>) {
        let self = this;
        self.super_basic_block_data(block, data);
        let written_only_inside_own_block_locals = self.written_only_inside_own_block_locals;
        for (let local of written_only_inside_own_block_locals.drain()) {
            self.tcx.debug_assert_eq(self.can_const_prop.get(local), ConstPropMode.OnlyInsideOwnBlock);
            self.remove_const(local);
        }
        if (self.tcx.debug_assertions) {
            for (let [local, mode] of self.can_const_prop.iter_enumerated()) {
                switch (mode) {
                    case ConstPropMode.FullConstProp: break;
                    case ConstPropMode.NoPropagation:
                    case ConstPropMode.OnlyInsideOwnBlock: {
                        self.ensure_not_propagated(Number(local));
                    }
                }
            }
        }
    }

}

const MAX_ALLOC_LIMIT = 1024;

export enum ConstPropMode { FullConstProp, OnlyInsideOwnBlock, NoPropagation }

class CanConstProp<tcx> extends PlaceVisitor<tcx> {
    constructor(
        readonly can_const_prop: IndexVec<Local, ConstPropMode>,
        readonly found_assignment: DenseBitSet<Local>,
    ) { super(); }
    static check<tcx>(tcx: TyCtxt<tcx>, body: Body<tcx>): IndexVec<Local, ConstPropMode> {
        let cpv = new CanConstProp<tcx>(
            IndexVec.from_elem(ConstPropMode.FullConstProp, body.local_decls),
            DenseBitSet.new_empty(body.local_decls.length),
        );
        for (let local = 0; local < body.local_decls.length; local++) {
            let ty = body.local_decls[local];
            let layout = tcx.layout_of(ty);
            if (!layout || layout.size >= MAX_ALLOC_LIMIT) {
                cpv.can_const_prop.set(local, ConstPropMode.NoPropagation);
                continue;
            }
        }
        for (let arg of body.args_iter()) {
            cpv.found_assignment.insert(arg);
        }
        cpv.visit_body(body);
        return cpv.can_const_prop;
    }
    visit_place(place: LocalPlace<tcx>, context: PlaceContext, loc: Location) {
        let self = this;
        self.visit_local(place.index(), context, loc);
    }

    visit_local(local: Local, context: PlaceContext, _: Location) {
        let self = this;
        switch (context) {
            case PlaceContext.Call:
            case PlaceContext.Store: {
                if (!self.found_assignment.insert(local)) {
                    switch (self.can_const_prop.get(local)) {
                        case ConstPropMode.OnlyInsideOwnBlock: break;
                        case ConstPropMode.NoPropagation: break;
                        case ConstPropMode.FullConstProp: {
                            self.can_const_prop.set(local, ConstPropMode.OnlyInsideOwnBlock);
                        }
                    }
                }
                break;
            }
            case PlaceContext.SharedBorrow: {
                self.can_const_prop.set(local, ConstPropMode.NoPropagation);
            }
        }
    }

}

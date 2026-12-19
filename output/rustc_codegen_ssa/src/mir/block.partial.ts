import { mir, Span, Spanned, FnAbi, PassMode, OperandRef, CachedLlbb, Instance, Size, UnrollAttr, Bx, Value, ReturnSlot, ReturnDest, Option, bool, Move } from "../../../../src/codegen";

import { FunctionCx as Base } from "./statement.partial";



enum MergingSucc { False, True }

enum CallKind { Normal, Tail }

class TerminatorCodegenHelper<tcx> {
    constructor(readonly bb: mir.BasicBlock, readonly terminator: mir.Terminator<tcx>) {}

    funclet_br(fx: FunctionCx<tcx>, bx: Bx, target: mir.BasicBlock, mergeable_succ: bool, loop_hint_attrs: UnrollAttr[]): MergingSucc {
        let { needs_landing_pad, is_cleanupret } = fx.llbb_characteristics(this.bb, target);
        if (mergeable_succ && !needs_landing_pad && !is_cleanupret) {
            return MergingSucc.True;
        } else {
            let lltarget = fx.llbb(target);
            bx.br_with_attrs(lltarget, loop_hint_attrs);
            return MergingSucc.False;
        }
    }

    do_call(
        fx: FunctionCx<tcx>, bx: Bx, fn_abi: FnAbi, fn_ptr: Value,
        return_slot: ReturnSlot, llargs: OperandRef[],
        destination: Option<{ret_dest: ReturnDest, target: mir.BasicBlock}>,
        unwind: mir.UnwindAction, lifetime_ends_after_call: [Value, Size][],
        instance: Instance, kind: CallKind, mergeable_succ: bool,
    ): MergingSucc {
        let fn_ty = bx.fn_decl_backend_type(fn_abi);
        let llret = bx.call(fn_ty, null, fn_abi, fn_ptr, return_slot, llargs, null, instance);
        if (destination) {
            let { ret_dest, target } = destination;
            for (let [tmp, size] of lifetime_ends_after_call) bx.lifetime_end(tmp, size);
            fx.store_return(bx, ret_dest, fn_abi.ret, llret);
            return this.funclet_br(fx, bx, target, mergeable_succ, []);
        } else {
            bx.unreachable();
            return MergingSucc.False;
        }
    }
}

export class FunctionCx<tcx> extends Base<tcx> {
    codegen_return_terminator(bx: Bx) {
        switch (this.fn_abi.ret.mode) {
            case PassMode.Ignore: case PassMode.Indirect:
                bx.ret_void();
                return;
            case PassMode.Direct: {
                let op = this.locals(0).load(bx);
                bx.ret(op.immediate());
                return;
            }
        }
    }

    codegen_switchint_terminator(
        helper: TerminatorCodegenHelper<tcx>, bx: Bx, discr: mir.Operand<tcx>, targets: mir.SwitchTargets,
    ) {
        let discr_value = this.codegen_operand(bx, discr).immediate().text;
        let [test_value, target, otherwise] = targets.as_static_if();
        let lltarget = this.llbb(target);
        let llotherwise = this.llbb(otherwise);
        switch (test_value) {
            case 0: bx.cond_br_with_expect(discr_value, llotherwise, lltarget, null); break;
            case 1: bx.cond_br_with_expect(discr_value, lltarget, llotherwise, null); break;
            default: throw SyntaxError("boolean switch");
        }
    }

    codegen_assert_terminator(
        helper: TerminatorCodegenHelper<tcx>, bx: Bx, terminator: mir.Terminator<tcx>,
        cond: mir.Operand<tcx>, expected: bool, msg: mir.AssertMessage<tcx>, target: mir.BasicBlock,
        unwind: mir.UnwindAction, mergeable_succ: bool,
    ): MergingSucc {
        let span = terminator.source_info.span;
        let value = this.codegen_operand(bx, cond).immediate().text;
        let lltarget = this.llbb(target);
        let panic_block = bx.append_sibling_block("panic");
        if (expected) {
            bx.cond_br(value, lltarget, panic_block);
        } else {
            bx.cond_br(value, panic_block, lltarget);
        }
        bx.switch_to_block(panic_block);
        this.set_debug_loc(bx, terminator.source_info);
        let location = this.get_caller_location(bx, terminator.source_info);
        let lang_item = this.panic_function(msg);
        let args = [location];
        let {fn_abi, llfn, instance} = this.build_langcall(bx, span, lang_item);
        let merging_succ = helper.do_call(
            this, bx, fn_abi, llfn, "Direct", args, null, unwind, [], instance, CallKind.Normal, false,
        );
        if (merging_succ !== MergingSucc.False) throw Error();
        return MergingSucc.False;
    }

    codegen_call_terminator(
        helper: TerminatorCodegenHelper<tcx>, bx: Bx,
        terminator: mir.Terminator<tcx>, func: mir.Operand<tcx>,
        args: readonly Spanned<mir.Operand<tcx>>[], destination: mir.Place<tcx>,
        target: Option<mir.BasicBlock>, unwind: mir.UnwindAction, fn_span: Span,
        kind: CallKind, mergeable_succ: bool,
    ): MergingSucc {
        let source_info = { span: fn_span, scope: terminator.source_info.scope };
        let callee = this.codegen_operand(bx, func);
        let instance = Instance.expect_resolve(callee, fn_span);
        let fn_abi = bx.fn_abi_of_instance(instance);
        let arg_count = fn_abi.args.length;
        let llargs: OperandRef[] = [];
        let { return_dest, return_slot } = this.make_return_dest(bx, destination, fn_abi.ret);
        let dest = target === null ? null : { ret_dest: return_dest, target };
        let lifetime_ends_after_call: [Value, Size][] = [];
        let i = 0;
        for (let arg of args) {
            let op = this.codegen_operand(bx, arg.node);
            let by_move = arg.node instanceof Move;
            this.codegen_argument(bx, fn_abi.conv, op, by_move, llargs, fn_abi.args[i], lifetime_ends_after_call);
            i++;
        }
        if (i !== arg_count) throw SyntaxError();
        let fn_ptr = bx.get_fn_addr(instance);
        this.set_debug_loc(bx, source_info);
        return helper.do_call(this, bx, fn_abi, fn_ptr, return_slot, llargs, dest, unwind, lifetime_ends_after_call, instance, kind, mergeable_succ);
    }

    codegen_block(bb: mir.BasicBlock, llbb: Bx.BasicBlock) {
        let bx = Bx.build(this.cx, llbb);
        let mir = this.mir;
        for (;;) {
            let data = mir.basic_blocks.get(bb);
            for (let statement of data.statements) this.codegen_statement(bx, statement);
            this.codegen_stmt_debuginfos(bx, data.after_last_stmt_debuginfos);
            let merging_succ = this.codegen_terminator(bx, bb, data.terminator);
            if (MergingSucc.False === merging_succ) break;

            let successors = this.successors(data.terminator);
            let succ = successors.next().unwrap();
            if (this.cached_llbbs.get(succ) !== CachedLlbb.None) throw Error();
            this.cached_llbbs.set(succ, CachedLlbb.Skip);
            bb = succ;
        }
    }

    codegen_terminator(bx: Bx, bb: mir.BasicBlock, terminator: mir.Terminator<tcx>): MergingSucc {
        let helper = new TerminatorCodegenHelper(bb, terminator);
        let mergeable_succ = () => {
            let successors = this.successors(terminator);
            let succ = successors.next();
            if (succ.is_some() && successors.next().is_none()) {
                let succ_pred = this.predecessors.get(succ.unwrap());
                return succ_pred === bb;
            }
            return false;
        };
        this.set_debug_loc(bx, terminator.source_info);
        switch (terminator.kind.tag) {
            case "Goto": {
                let { target, loop_hint_attrs } = terminator.kind;
                return helper.funclet_br(this, bx, target, mergeable_succ(), loop_hint_attrs);
            }
            case "SwitchInt": {
                let { discr, targets } = terminator.kind;
                this.codegen_switchint_terminator(helper, bx, discr, targets);
                return MergingSucc.False;
            }
            case "Return":
                this.codegen_return_terminator(bx);
                return MergingSucc.False;
            case "Unreachable":
                bx.unreachable();
                return MergingSucc.False;
            case "Assert": {
                let { cond, expected, msg, target, unwind } = terminator.kind;
                return this.codegen_assert_terminator(
                    helper, bx, terminator, cond, expected, msg, target, unwind, mergeable_succ(),
                );
            }
            case "Call": {
                let { func, args, destination, target, unwind, fn_span } = terminator.kind;
                return this.codegen_call_terminator(
                    helper, bx, terminator, func, args, destination, target, unwind, fn_span, CallKind.Normal, mergeable_succ(),
                );
            }
        }
    }
}

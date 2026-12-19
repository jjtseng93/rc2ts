import { BasicBlock, Value, FunctionSignature, GenericCx, Funclet, SmallVec, SmallCStr, Option, ll, llvm, Base, Immediate, UNNAMED, math, Layout, OverflowOp, IntPredicate, RealPredicate, Signedness } from "../../../src/llvm";

export class SBuilder extends Base {
    call(llty: FunctionSignature<ll>, llfn: Value<ll>, args: Value<ll>[], funclet: Option<Funclet<ll>>): Value<ll> {
        args = this.check_call(llty, llfn, args);
        let funclet_bundle = funclet?.bundle();
        let bundles = SmallVec.new();
        if (funclet_bundle) bundles.push(funclet_bundle);
        return llvm.LLVMBuildCallWithOperandBundles(
            this.llbuilder(), llty, llfn, args, args.length, bundles, bundles.length, "",
        );
    }

    static with_cx(scx: GenericCx<ll>): SBuilder {
        let llbuilder_raw = llvm.LLVMCreateBuilderForModule(scx.llmod);
        return new SBuilder(llbuilder_raw, scx);
    }

    static append_block(cx: GenericCx<ll>, llfn: Value<ll>, name: string): BasicBlock {
        let cname = SmallCStr.new(name);
        return llvm.LLVMAppendBasicBlockInContext(cx.llcx(), llfn, cname.as_ptr());
    }

    llbuilder() { return this.llbuilder_raw.as_ref(); }

    ret_void() {
        llvm.LLVMBuildRetVoid(this.llbuilder());
    }

    ret(v: Value<ll>) {
        llvm.LLVMBuildRet(this.llbuilder(), v);
    }

    static build(cx: GenericCx<ll>, llbb: BasicBlock): SBuilder {
        let bx = SBuilder.with_cx(cx);
        llvm.LLVMPositionBuilderAtEnd(bx.llbuilder(), llbb);
        return bx;
    }

    llbb(): BasicBlock {
        return llvm.LLVMGetInsertBlock(this.llbuilder());
    }

    br(dest: BasicBlock) {
        llvm.LLVMBuildBr(this.llbuilder(), dest);
    }

    unreachable() {
        llvm.LLVMBuildUnreachable(this.llbuilder());
    }

    llfn(): Value {
        return llvm.LLVMGetBasicBlockParent(this.llbb());
    }

    append_sibling_block(name: string): BasicBlock {
        return SBuilder.append_block(this.cx, this.llfn(), name);
    }

    switch_to_block(llbb: BasicBlock) {
        this.llbuilder_raw = SBuilder.build(this.cx, llbb).llbuilder_raw;
    }

    cond_br(cond: Value<ll>, then_llbb: BasicBlock, else_llbb: BasicBlock) {
        llvm.LLVMBuildCondBr(this.llbuilder(), cond, then_llbb, else_llbb);
    }

    store(val: Immediate, ptr: Immediate, align: number): Immediate {
        let store = llvm.LLVMBuildStore(this.llbuilder(), val, ptr);
        llvm.LLVMSetAlignment(store, align);
        return store;
    }

    load(ty: string, ptr: Immediate, align: number): Immediate {
        let load = llvm.LLVMBuildLoad2(this.llbuilder(), ty, ptr, UNNAMED);
        llvm.LLVMSetAlignment(load, align);
        return load;
    }

    add = math("LLVMBuildAdd");
    fadd = math("LLVMBuildFAdd");
    sub = math("LLVMBuildSub");
    fsub = math("LLVMBuildFSub");
    mul = math("LLVMBuildMul");
    fmul = math("LLVMBuildFMul");
    udiv = math("LLVMBuildUDiv");
    sdiv = math("LLVMBuildSDiv");
    fdiv = math("LLVMBuildFDiv");
    urem = math("LLVMBuildURem");
    srem = math("LLVMBuildSRem");
    frem = math("LLVMBuildFRem");
    shl = math("LLVMBuildShl");
    lshr = math("LLVMBuildLShr");
    ashr = math("LLVMBuildAShr");
    and = math("LLVMBuildAnd");
    or = math("LLVMBuildOr");
    xor = math("LLVMBuildXor");
    neg = math("LLVMBuildNeg");
    fneg = math("LLVMBuildFNeg");
    not = math("LLVMBuildNot");

    checked_binop(oop: OverflowOp, ty: Layout, lhs: Immediate, rhs: Immediate): [Immediate, Immediate] {
        let self = this;
        let signedness = ty.signedness();
        let width = ty.scalar.width;
        if (signedness === Signedness.Unsigned) {
            switch (oop) {
                case OverflowOp.Sub: {
                    let sub = self.sub(lhs, rhs);
                    let cmp = self.icmp(IntPredicate.IntULT, lhs, rhs);
                    return [sub, cmp];
                }
                case OverflowOp.Add: {
                    let add = self.add(lhs, rhs);
                    let cmp = self.icmp(IntPredicate.IntULT, add, lhs);
                    return [add, cmp];
                }
                case OverflowOp.Mul: break;
            }
        }
        let oop_str = oop === OverflowOp.Add ? "add" : oop === OverflowOp.Sub ? "sub" : "mul";
        let signedness_str = signedness === Signedness.Signed ? "s" : "u";
        let name = "llvm." + signedness_str + oop_str + ".with.overflow";
        let res = self.call_intrinsic(name, width, [lhs, rhs]);
        return [self.extract_value(res, 0), self.extract_value(res, 1)];
    }

    from_immediate(val: Immediate): Immediate {
        if (val.ty === "i1") return this.zext(val, "i8");
        return val;
    }

    to_immediate_scalar(val: Immediate, scalar: Layout): Immediate {
        if (scalar.is_bool()) return this.trunc(val, "i1");
        return val;
    }

    alloca_with_ty(layout: Layout): Immediate {
        let bx = SBuilder.with_cx(this.cx);
        let scalable_vector_ty = layout.llvm_type();
        let alloca = llvm.LLVMBuildAlloca(bx.llbuilder(), scalable_vector_ty, UNNAMED);
        llvm.LLVMSetAlignment(alloca, layout.align);
        return alloca;
    }

    trunc(val: Immediate, dest_ty: string): Immediate {
        return llvm.LLVMBuildTrunc(this.llbuilder(), val, dest_ty, UNNAMED);
    }

    zext(val: Immediate, dest_ty: string): Immediate {
        return llvm.LLVMBuildZExt(this.llbuilder(), val, dest_ty, UNNAMED);
    }

    icmp(op: IntPredicate, lhs: Immediate, rhs: Immediate): Immediate {
        return llvm.LLVMBuildICmp(this.llbuilder(), op, lhs, rhs, UNNAMED);
    }

    fcmp(op: RealPredicate, lhs: Immediate, rhs: Immediate): Immediate {
        return llvm.LLVMBuildFCmp(this.llbuilder(), op, lhs, rhs, UNNAMED);
    }

    extract_value(agg_val: Immediate, idx: number): Immediate {
        return llvm.LLVMBuildExtractValue(this.llbuilder(), agg_val, idx, UNNAMED);
    }
}

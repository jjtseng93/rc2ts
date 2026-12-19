import { BasicBlock, Value, FunctionSignature, GenericCx, Funclet, SmallVec, SmallCStr, Option, ll, llvm, Base } from "../../../src/llvm";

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
}

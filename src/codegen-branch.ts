import {item} from "./fragment";
import {select} from "./projection";

export function branchMethods(fx:string[],source:string[]){
  function project(name:string,...exprs:string[]){
    const f=item(fx,"fn",name);
    source.push([...f.head,"{",...select(f.body,...exprs),"}"].join(" "));
  }
  project("codegen_switchint_terminator",
    "let discr=self.codegen_operand(bx,discr);let discr_value=discr.immediate();",
    "let mut target_iter=targets.iter();if target_iter.len()==1{let(test_value,target)=target_iter.next().unwrap();let otherwise=targets.otherwise();let lltarget=helper.llbb_with_cleanup(self,target);let llotherwise=helper.llbb_with_cleanup(self,otherwise);",
    "match test_value{0=>{","bx.cond_br_with_expect(discr_value,llotherwise,lltarget,expect);}1=>{bx.cond_br_with_expect(discr_value,lltarget,llotherwise,expect);}","}","}");
  project("codegen_assert_terminator",
    "let span=terminator.source_info.span;let cond=self.codegen_operand(bx,cond).immediate();",
    "let lltarget=helper.llbb_with_cleanup(self,target);let panic_block=bx.append_sibling_block(\"panic\");if expected{bx.cond_br(cond,lltarget,panic_block);}else{bx.cond_br(cond,panic_block,lltarget);}bx.switch_to_block(panic_block);self.set_debug_loc(bx,terminator.source_info);",
    "let location=self.get_caller_location(bx,terminator.source_info).immediate();let(lang_item,args)=match msg{","_=>{(msg.panic_function(),vec![location])}};",
    "let(fn_abi,llfn,instance)=common::build_langcall(bx,span,lang_item);let merging_succ=helper.do_call(self,bx,fn_abi,llfn,ReturnSlot::Direct,&args,None,unwind,&[],Some(instance),CallKind::Normal,false,);",
    "assert_eq!(merging_succ,MergingSucc::False);MergingSucc::False");
  return `    codegen_switchint_terminator(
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
    }`;
}

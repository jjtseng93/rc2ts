import {scalarBuilder} from "./llvm-scalar-fragment";
import {branchMethods} from "./codegen-branch";
import {resolve} from "node:path";
import {rustTokens,groupEnd} from "./rust";
import {item,top} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(value:unknown,subject:string):asserts value{
  if(!value)throw SyntaxError("不支援的 codegen 片段 "+subject);
}
// Locate the impl by its self type, including impls with nested generic bounds.
export function methods(t:Tokens,name:string,anchor:string){
  const matches:Tokens[]=[];
  for(let i=0;i<t.length;i++){
    if(["{","(","["].includes(t[i])){i=groupEnd(t,i)-1;continue;}
    if(t[i]!=="impl")continue;
    const start=top(t,"{",i);
    if(!t.slice(i,start).includes(name))continue;
    const body=t.slice(start+1,groupEnd(t,start)-1);
    if(top(body,anchor)<body.length)matches.push(body);
  }
  check(matches.length===1,name+"::"+anchor);
  return matches[0];
}
// Select ordered Rust expressions from the supported path. Missing or
// reordered operations must stop regeneration on an upstream update.
function project(body:Tokens,...expressions:string[]){
  const selected:Tokens=[];
  let pos=0;
  for(const expr of expressions){
    const pattern=rustTokens(expr);
    while(pos<body.length && !pattern.every((x,j)=>body[pos+j]===x))pos++;
    check(pos<body.length,expr);
    selected.push(...body.slice(pos,pos+pattern.length));
    pos+=pattern.length;
  }
  return selected;
}
function method(body:Tokens,name:string,source:string[],...expressions:string[]){
  const fn=item(body,"fn",name);
  const b=expressions.length?project(fn.body,...expressions):fn.body;
  source.push([...fn.head,"{",...b,"}"].join(" "));
  return b;
}
function builder(t:Tokens,source:string[]){
  const simple=methods(t,"SBuilder","call"),generic=methods(t,"GenericBuilder","append_block");
  const call=method(simple,"call",source,
    "let args = self.check_call(llty, llfn, args);",
    "let funclet_bundle = funclet.map(|funclet| funclet.bundle());",
    "let mut bundles: SmallVec<[_; 2]> = SmallVec::new();",
    "if let Some(funclet_bundle) = funclet_bundle { bundles.push(funclet_bundle); }",
    'unsafe { llvm::LLVMBuildCallWithOperandBundles(self.llbuilder(),llty,llfn,args.as_ptr(),args.len() as c_uint,bundles.as_ptr(),bundles.len() as c_uint,c"".as_ptr(),) }');
  const out=[`export class SBuilder extends Base {
    call(llty: FunctionSignature<ll>, llfn: Value<ll>, args: Value<ll>[], funclet: Option<Funclet<ll>>): Value<ll> {
        args = this.check_call(llty, llfn, args);
        let funclet_bundle = funclet?.bundle();
        let bundles = SmallVec.new();
        if (funclet_bundle) bundles.push(funclet_bundle);
        return llvm.${call[call.indexOf("llvm")+2]}(
            this.llbuilder(), llty, llfn, args, args.length, bundles, bundles.length, "",
        );
    }`];
  const init=method(generic,"with_cx",source);
  check(init.join("")==="letllbuilder_raw=unsafe{llvm::LLVMCreateBuilderForModule(scx.deref().borrow().llmod)};GenericBuilder{llbuilder_raw,cx:scx,span:rustc_span::DUMMY_SP}",init.join(" "));
  out.push(`    static with_cx(scx: GenericCx<ll>): SBuilder {
        let llbuilder_raw = llvm.LLVMCreateBuilderForModule(scx.llmod);
        return new SBuilder(llbuilder_raw, scx);
    }`);
  for(const name of ["append_block","llbuilder","ret_void","ret","build"]){
    const b=method(generic,name,source);
    const s=b.join("");
    if(name==="append_block"){
      check(s==="unsafe{letname=SmallCStr::new(name);llvm::LLVMAppendBasicBlockInContext(cx.llcx(),llfn,name.as_ptr())}",s);
      out.push(`    static append_block(cx: GenericCx<ll>, llfn: Value<ll>, name: string): BasicBlock {
        let cname = SmallCStr.new(name);
        return llvm.LLVMAppendBasicBlockInContext(cx.llcx(), llfn, cname.as_ptr());
    }`);
    }else if(name==="llbuilder"){
      check(s==="unsafe{self.llbuilder_raw.as_ref()}",s);
      out.push(`    llbuilder() { return this.llbuilder_raw.as_ref(); }`);
    }else if(name==="build"){
      check(s==="letbx=Self::with_cx(cx);unsafe{llvm::LLVMPositionBuilderAtEnd(bx.llbuilder(),llbb);}bx",s);
      out.push(`    static build(cx: GenericCx<ll>, llbb: BasicBlock): SBuilder {
        let bx = SBuilder.with_cx(cx);
        llvm.LLVMPositionBuilderAtEnd(bx.llbuilder(), llbb);
        return bx;
    }`);
    }else{
      const ret=s.match(/^(?:unsafe\{)?llvm::(LLVMBuildRet(?:Void)?)\(self\.llbuilder\(\)(,v)?\);\}?$/);
      check(ret && (name==="ret")===!!ret[2],s);
      out.push(`    ${name}(${ret[2]?"v: Value<ll>":""}) {
        llvm.${ret[1]}(this.llbuilder()${ret[2]?", v":""});
    }`);
    }
  }
  const full=methods(t,"BuilderMethods","llbb");
  for(const name of ["llbb","br","unreachable","llfn"]){
    const b=method(name==="llfn"?methods(t,"Builder","llfn"):full,name,source);
    const m=b.join("").match(/^unsafe\{llvm::(LLVM\w+)\(self\.(llbuilder|llbb)\(\)(,dest)?\)(;?)\}$/);
    check(m,b.join(" "));
    out.push(`    ${name}(${m[3]?"dest: BasicBlock":""})${name==="llbb"?": BasicBlock":name==="llfn"?": Value":""} {
        ${m[4]?"":"return "}llvm.${m[1]}(this.${m[2]}()${m[3]?", dest":""});
    }`);
  }
  method(full,"append_sibling_block",source,"Self::append_block(self.cx,self.llfn(),name)");
  method(full,"switch_to_block",source,"*self=Self::build(self.cx,llbb)");
  method(full,"cond_br",source,"unsafe{llvm::LLVMBuildCondBr(self.llbuilder(),cond,then_llbb,else_llbb);}");
  out.push(`    append_sibling_block(name: string): BasicBlock {
        return SBuilder.append_block(this.cx, this.llfn(), name);
    }

    switch_to_block(llbb: BasicBlock) {
        this.llbuilder_raw = SBuilder.build(this.cx, llbb).llbuilder_raw;
    }

    cond_br(cond: Value<ll>, then_llbb: BasicBlock, else_llbb: BasicBlock) {
        llvm.LLVMBuildCondBr(this.llbuilder(), cond, then_llbb, else_llbb);
    }`);
  scalarBuilder(t,generic,full,source,out);
  return out.join("\n\n")+"\n}";
}

export async function codegenFragment(name:"builder"|"block",input?:string){
  const llvm=name==="builder";
  const path=llvm?"rustc_codegen_llvm/src/builder":"rustc_codegen_ssa/src/mir/block";
  const target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(resolve(import.meta.dir,"../compiler",path+".rs")).text());
  const source=macroUses(t,llvm?["BasicBlock","Value","FunctionSignature","GenericCx","Funclet","SmallVec","SmallCStr"]:
    ["Span","Spanned","FnAbi","PassMode","FunctionCx","CachedLlbb","Instance","Size","UnrollAttr"]);
  const types=llvm?"BasicBlock, Value, FunctionSignature, GenericCx, Funclet, SmallVec, SmallCStr, Option, ll, llvm, Base, Immediate, UNNAMED, math, Layout, OverflowOp, IntPredicate, RealPredicate, Signedness":
    "mir, Span, Spanned, FnAbi, PassMode, OperandRef, CachedLlbb, Instance, Size, UnrollAttr, Bx, Value, ReturnSlot, ReturnDest, Option, bool, Move";
  const ts='import { '+types+' } from "'+modulePath(target,resolve(import.meta.dir,llvm?"llvm":"codegen"))+'";\n\n'+
    (llvm?builder(t,source):block(t,source))+"\n";
  return {target,ts,report:checkSimilarity(path+".rs 片段",source.join("\n"),ts)};
}
function block(t:Tokens,source:string[]){
  const helper=methods(t,"TerminatorCodegenHelper","do_call"),fx=methods(t,"FunctionCx","codegen_block");
  const out:string[]=['import { FunctionCx as Base } from "./statement.partial";',""];
  for(const name of ["MergingSucc","CallKind"]){
    const def=item(t,"enum",name);
    source.push(def.tokens.join(" "));
    out.push("enum "+name+" { "+def.body.join("").replace(/,$/,"").replaceAll(",",", ")+" }");
  }
  source.push(item(t,"struct","TerminatorCodegenHelper").tokens.join(" "));
  method(helper,"funclet_br",source,
    "let (needs_landing_pad, is_cleanupret) = self.llbb_characteristics(fx, target);",
    "if mergeable_succ && !needs_landing_pad && !is_cleanupret { MergingSucc::True } else {",
    "let mut lltarget = fx.llbb(target);","bx.br_with_attrs(lltarget, loop_hint_attrs);","MergingSucc::False }");
  method(helper,"do_call",source,
    "let fn_ty = bx.fn_decl_backend_type(fn_abi);",
    "let llret = bx.call(fn_ty, caller_attrs, Some(fn_abi), fn_ptr, return_slot, llargs, self.funclet(fx), instance,);",
    "if let Some((ret_dest, target)) = destination {",
    "for &(tmp, size) in lifetime_ends_after_call { bx.lifetime_end(tmp, size); }",
    "fx.store_return(bx, ret_dest, &fn_abi.ret, llret);",
    "self.funclet_br(fx, bx, target, mergeable_succ, &[]) } else { bx.unreachable(); MergingSucc::False }");
  out.push(`class TerminatorCodegenHelper<tcx> {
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
}`);
  method(fx,"codegen_return_terminator",source,
    "let llval = match &self.fn_abi.ret.mode { PassMode::Ignore | PassMode::Indirect { .. } => { bx.ret_void(); return; }","};");
  const branches=branchMethods(fx,source);
  const call=method(fx,"codegen_call_terminator",source,
    "let source_info = mir::SourceInfo { span: fn_span, ..terminator.source_info };",
    "let callee = self.codegen_operand(bx, func);",
    "let instance = ty::Instance::expect_resolve(bx.tcx(),bx.typing_env(),def_id,generic_args.no_bound_vars().unwrap(),fn_span,);",
    "let fn_abi = match instance { Some(instance) => bx.fn_abi_of_instance(instance, extra_args),","};",
    "let arg_count = fn_abi.args.len() + fn_abi.ret.is_indirect() as usize;",
    "let mut llargs = Vec::with_capacity(arg_count);",
    "let (return_dest, return_slot) = self.make_return_dest(bx, destination, &fn_abi.ret);",
    "let mut lifetime_ends_after_call: Vec<(Bx::Value, Size)> = Vec::new();",
    "for (i, arg) in first_args.iter().enumerate() { let mut op = self.codegen_operand(bx, &arg.node);",
    "matches!(arg.node, mir::Operand::Move(_))","self.codegen_argument(bx,fn_abi.conv,op,by_move,&mut llargs,&fn_abi.args[i],&mut lifetime_ends_after_call,); }",
    "bx.get_fn_addr(instance,bx.sess().pointer_authentication_functions())",
    "self.set_debug_loc(bx,source_info);",
    "helper.do_call(self,bx,fn_abi,fn_ptr,return_slot,&llargs,destination,unwind,&lifetime_ends_after_call,instance,kind,mergeable_succ,)");
  const tail=call.slice(call.lastIndexOf("helper")).join("").replace("self,","this,").replaceAll("&","").replace(",destination,",",dest,").replace(",)",")").replaceAll(",",", ");
  out.push(`export class FunctionCx<tcx> extends Base<tcx> {
    codegen_return_terminator(bx: Bx) {
        switch (this.fn_abi.ret.mode) {
            case PassMode.Ignore: case PassMode.Indirect:
                bx.ret_void();
                return;
            default: throw SyntaxError();
        }
    }

${branches}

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
        return ${tail};
    }`);
  method(fx,"codegen_block",source,
    "let bx = &mut Bx::build(self.cx,llbb); let mir = self.mir; loop { let data = &mir[bb];",
    "for statement in &data.statements {self.codegen_statement(bx,statement);} self.codegen_stmt_debuginfos(bx,&data.after_last_stmt_debuginfos);",
    "let merging_succ = self.codegen_terminator(bx,bb,&data.terminator); if let MergingSucc::False = merging_succ {break;}",
    "let mut successors = data.terminator.successors(); let succ = successors.next().unwrap();",
    "assert!(matches!(self.cached_llbbs[succ], CachedLlbb::None)); self.cached_llbbs[succ] = CachedLlbb::Skip; bb = succ; }");
  const dispatch=method(fx,"codegen_terminator",source,
    "let helper = TerminatorCodegenHelper {bb,terminator};",
    "let mergeable_succ = || { let mut successors = terminator.successors(); if let Some(succ) = successors.next() && successors.next().is_none() && let &[succ_pred] = self.mir.basic_blocks.predecessors()[succ].as_slice() { assert_eq!(succ_pred, bb); true } else { false } };",
    "self.set_debug_loc(bx,terminator.source_info); match terminator.kind {",
    "mir::TerminatorKind::Goto {target,ref loop_hint_attrs} => {helper.funclet_br(self,bx,target,mergeable_succ(),loop_hint_attrs)}",
    "mir::TerminatorKind::SwitchInt{ref discr,ref targets}=>{self.codegen_switchint_terminator(helper,bx,discr,targets);MergingSucc::False}",
    "mir::TerminatorKind::Return => {self.codegen_return_terminator(bx); MergingSucc::False}",
    "mir::TerminatorKind::Unreachable => {bx.unreachable(); MergingSucc::False}",
    "mir::TerminatorKind::Assert{ref cond,expected,ref msg,target,unwind}=>self.codegen_assert_terminator(helper,bx,terminator,cond,expected,msg,target,unwind,mergeable_succ(),),",
    "mir::TerminatorKind::Call {ref func,ref args,destination,target,unwind,call_source:_,fn_span,} => self.codegen_call_terminator(helper,bx,terminator,func,args,destination,target,unwind,fn_span,CallKind::Normal,mergeable_succ(),),","}");
  const start=dispatch.indexOf("codegen_call_terminator");
  const args=dispatch.slice(start+2,groupEnd(dispatch,start+1)-1).join("").replace("::",".").replace(/,$/,"").replaceAll(",",", ");
  out.push(`    codegen_block(bb: mir.BasicBlock, llbb: Bx.BasicBlock) {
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
                    ${args},
                );
            }
        }
    }
}`);
  return out.join("\n\n");
}

if(import.meta.main){
  for(const name of ["builder","block"] as const){
    const {target,ts,report}=await codegenFragment(name);
    console.log(report);
    await Bun.write(target,ts);
  }
}

// Lower exhaustive match arms independently. Captured constants in one
// arm do not constrain any other arm or the order of alternatives.
import type {Row} from "./item-syntax";
import {arms} from "./query-patterns";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const cleanup="if let UnwindAction::Cleanup(_)=unwind {self.@fee+=@landing;}";
const charge=`if (unwind.tag === UnwindAction.Cleanup) {
                    self.@fee += @landing;
                }`;
const patterns:Record<string,string>={
  Drop:"{place,unwind,..}",Call:"{func,unwind,..}",TailCall:"{..}",SwitchInt:"{discr,targets}",
  Assert:"{unwind,msg,..}",InlineAsm:"{unwind,..}",Goto:"{..}",UnwindTerminate:"(..)",
  UnwindResume:"",Unreachable:"",Return:"",
};

export function costBranches(row:Row,env:Capture,rates:Set<string>,notes:(anchor:string)=>string){
  const lines=[],left=new Set(Object.keys(patterns));
  let invalid=false;
  for(const {patterns:lhs,body} of arms(row)){
    const a:Capture=Object.assign(Object.create(null),env);
    const emit=(rust:string,code:string)=>{
      requireShape(body,rust,a);
      for(const k of ["landing","base","high","gain"])
        if(a[k])need(rates.has(a[k]),"unknown cost constant");
      lines.push(substitute(code,a));
    };
    if(lhs[0][1]==="@"){
      need(!invalid&&lhs.length===1,"duplicate error arm");invalid=true;
      requireShape(lhs[0],`kind @@(TerminatorKind::FalseUnwind{..}
        | TerminatorKind::FalseEdge{..} | TerminatorKind::Yield{..} | TerminatorKind::CoroutineDrop)`,a);
      emit('bug!("{kind:?} should not be in runtime MIR");',
        `            case TerminatorKind.FalseUnwind: case TerminatorKind.FalseEdge: case TerminatorKind.Yield: case TerminatorKind.CoroutineDrop:
                bug("{:?} should not be in runtime MIR",kind.debug());`);
      continue;
    }
    const key=lhs[0][2];
    for(const p of lhs){
      const k=p[2];
      need(left.delete(k)&&(!body.length||lhs.length===1),"non-disjoint cost patterns");
      requireShape(p,"TerminatorKind::"+k+patterns[k],a);
      lines.push("            case TerminatorKind."+k+":");
    }
    if(!body.length){lines.push("                break;");continue;}
    switch(key){
      case "Drop":
        lines.push(notes("let").trimEnd());
        emit(`let ty=self.@subst(place.ty(self.@body,self.@tcx).ty);
          if ty.needs_drop(self.@tcx,self.@env){self.@fee+=@base; ${cleanup}}`,
          `            {
                let {place,unwind} = kind;
                let ty = self.@subst(place.ty(self.@body,self.@tcx).ty);
                if (ty.needs_drop(self.@tcx,self.@env)) {
                    self.@fee += @base;
                    ${charge.replaceAll("\n","\n    ")}
                }
                break;
            }`);
        break;
      case "Call":
        lines.push(notes("TailCall").trimEnd());
        emit(`self.@fee+=if let Some((def_id,..))=func.const_fn_def()
            && self.@tcx.intrinsic(def_id).is_some(){@base}else{@high}; ${cleanup}`,
          `            if ("destination" in kind) {
                let {func,unwind} = kind;
                let def_id = func.const_fn_def();
                self.@fee += def_id && self.@tcx.intrinsic(def_id[0]) !== null ? @base : @high;
                ${charge}
            }
            break;`);
        break;
      case "SwitchInt":
        lines.push(notes("Assert").trimEnd());
        emit(`if matches!(discr,Operand::Constant(_)|Operand::RuntimeChecks(_)){self.@credit+=@gain;}
          else if targets.all_targets().len()>3{self.@fee+=@high;}
          else{self.@fee+=@base;}`,
          `            if ("discr" in kind) {
                let {discr,targets} = kind;
                if (discr.tag === Operand.Constant || discr.tag === Operand.RuntimeChecks) {
                    self.@credit += @gain;
                } else if (targets.all_targets().length > 3) {
                    self.@fee += @high;
                } else {
                    self.@fee += @base;
                }
            }
            break;`);
        break;
      case "Assert":
        emit(`self.@fee+=if msg.is_optional_overflow_check()
          && !self.@tcx.sess.opts.unstable_opts.inline_mir_preserve_debug.unwrap_or(self.@tcx.sess.overflow_checks())
          {@base}else{@high}; ${cleanup}`,`            if ("msg" in kind) {
                let {unwind,msg} = kind;
                self.@fee += msg.is_optional_overflow_check() &&
                    !unwrap_or(self.@tcx.sess.opts.unstable_opts.inline_mir_preserve_debug,self.@tcx.sess.overflow_checks())
                    ? @base : @high;
                ${charge}
            }
            break;`);
        break;
      case "InlineAsm":
        emit("self.@fee+=@base;"+cleanup,`            if ("operands" in kind) {
                self.@fee += @base;
                ${charge.replace("unwind.","kind.unwind.")}
            }
            break;`);
        break;
      default:{
        const target=body[2];
        need(target===a.fee||target===a.credit,"unknown balance");
        emit("self."+target+"+=@base"+(body.at(-1)===";"?";":""),"                self."+target+" += @base; break;");
      }
    }
  }
  need(invalid&&!left.size,"missing score arm");
  return lines.filter(Boolean);
}

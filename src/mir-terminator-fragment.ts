import {item,matchArms,groups} from "./fragment";
import {projection,select,upstream,writeFragments} from "./projection";
import {macroUses} from "./mbe-fragment";

export async function mirTerminatorFragment(input?:string){
  const file="rustc_middle/src/mir/terminator",t=await upstream(file,input);
  const source=macroUses(t,["LangItem"]);
  source.push(select(t,"use super::*;").join(" "));
  const out=['import { LangItem, BinOp, BasicBlock, Operand, TerminatorKind, SwitchTargets, ThinVec, match, Overflow, OverflowNeg, DivisionByZero, RemainderByZero } from "../../../../src/mir-terminator";',""];
  const kind=item(t,"impl","AssertKind"),f=item(kind.body,"fn","panic_function");
  const start=select(f.body,"use AssertKind::*;match self{");
  source.push(kind.head.join(" ")+" { "+f.head.join(" ")+" { "+start.join(" "));
  const cases:string[]=[];
  for(const arm of matchArms(f.body.slice(start.length,-1))){
    if(!["Overflow","OverflowNeg","DivisionByZero","RemainderByZero"].includes(arm.pattern[0]))continue;
    if(arm.value[0]==="bug")continue;
    const value=arm.value.join("").replaceAll("::",".");
    if(!/^LangItem\.Panic\w+$/.test(value))throw SyntaxError("panic lang item");
    source.push(arm.tokens.join(" "));
    if(arm.pattern[0]==="Overflow"){
      const op=arm.pattern.join("").match(/^Overflow\(BinOp::(\w+),_,_\)$/);
      if(!op)throw SyntaxError("overflow operation");
      cases.push("    [Overflow(BinOp."+op[1]+"), "+value+"],");
    }else cases.push("    ["+arm.pattern[0]+", "+value+"],");
  }
  source.push("} }");
  out.push("export const panic_function = match<LangItem>([",...cases,"]);","");
  const args=item(kind.body,"fn","fmt_assert_args");
  const prefix=select(args.body,"use AssertKind::*;match self{");
  source.push(args.head.join(" ")+" { "+prefix.join(" "));
  out.push("export const fmt_assert_args = match<string>([");
  const remaining=new Set(cases.map(v=>v.slice(v.indexOf("[")+1,v.indexOf(","))));
  for(const arm of matchArms(args.body.slice(prefix.length,-1))){
    const p=arm.pattern.join("");
    const op=/^Overflow\(BinOp::(\w+),(?:l|_),r\)$/.exec(p);
    if(!op && !/^(OverflowNeg|DivisionByZero|RemainderByZero)\(op\)$/.test(p))continue;
    const key=op?"Overflow(BinOp."+op[1]+")":arm.pattern[0];
    if(!remaining.delete(key))throw SyntaxError("unknown assertion "+key);
    const body=arm.value[0]==="{"?arm.value.slice(1,-1):arm.value;
    if(body.length!==7 || body.slice(0,5).join("")!=="write!(f," || body[6]!==")" || !body[5].startsWith('"'))
      throw SyntaxError("unsupported assert format");
    source.push(arm.tokens.join(" "));
    out.push("    ["+key+", "+body[5]+"],");
  }
  if(remaining.size)throw SyntaxError("incomplete assert formats");
  source.push("} } }");
  out.push("]);");
  const impl=groups(t,"impl","TerminatorKind").find(i=>i.body.includes("if_"))!;
  const branch=item(impl.body,"fn","if_");
  select(branch.body,"TerminatorKind::SwitchInt{discr:cond,targets:SwitchTargets::static_if(0,f,t)}");
  const go=item(impl.body,"fn","goto");
  select(go.body,"TerminatorKind::Goto{target,loop_hint_attrs:ThinVec::new()}");
  source.push(impl.head.join(" ")+" { "+branch.tokens.join(" ")+" "+go.tokens.join(" ")+" }");
  out.push("",`export function if_<tcx>(cond: Operand<tcx>, t: BasicBlock, f: BasicBlock): TerminatorKind<tcx> {
    return TerminatorKind.SwitchInt({ discr: cond, targets: SwitchTargets.static_if(0, f, t) });
}

export function goto<tcx>(target: BasicBlock): TerminatorKind<tcx> {
    return TerminatorKind.Goto({ target, loop_hint_attrs: ThinVec.new() });
}`);
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await mirTerminatorFragment()]);

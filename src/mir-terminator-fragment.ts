import {item,matchArms} from "./fragment";
import {projection,select,upstream,writeFragments} from "./projection";
import {macroUses} from "./mbe-fragment";

export async function mirTerminatorFragment(input?:string){
  const file="rustc_middle/src/mir/terminator",t=await upstream(file,input);
  const source=macroUses(t,["LangItem"]);
  source.push(select(t,"use super::*;").join(" "));
  const out=['import { LangItem, BinOp, match, Overflow, OverflowNeg, DivisionByZero, RemainderByZero } from "../../../../src/mir-terminator";',""];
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
  source.push("} } }");
  out.push("export const panic_function = match<LangItem>([",...cases,"]);");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await mirTerminatorFragment()]);

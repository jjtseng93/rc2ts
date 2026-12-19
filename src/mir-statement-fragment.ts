import {item,matchArms} from "./fragment";
import {irTypes} from "./ir-types";
import {projection,select,upstream,writeFragments} from "./projection";

export async function mirStatementFragment(input?:string){
  const file="rustc_middle/src/mir/statement",t=await upstream(file,input);
  const source=[select(t,"use super::*;").join(" ")];
  const out=['import { SourceInfo, StmtDebugInfos, StatementKind, BinOp, hir, arms, match, Option } from "../../../../src/mir-statement";',""];
  irTypes(t,source,out).record("Statement");
  const impl=item(t,"impl","Statement"),create=item(impl.body,"fn","new");
  source.push(impl.head.join(" ")+" { "+create.tokens.join(" ")+" }");
  select(create.body,"Statement{source_info,kind,debuginfos:StmtDebugInfos::default()}");
  out.push(`export const Statement = {
    new<tcx>(source_info: SourceInfo, kind: StatementKind<tcx>): Statement<tcx> {
        return { source_info, kind, debuginfos: StmtDebugInfos.default() };
    },
};
`);
  const ops=item(t,"impl","BinOp");
  source.push(ops.head.join(" ")+" {");
  for(const name of ["to_hir_binop","overflowing_to_wrapping","is_overflowing","wrapping_to_overflowing"]){
    const f=item(ops.body,"fn",name);
    if(name!=="to_hir_binop")source.push(f.tokens.join(" "));
    if(name==="is_overflowing"){
      select(f.body,"self.overflowing_to_wrapping().is_some()");
      out.push("export function is_overflowing(self: BinOp): boolean {","    return overflowing_to_wrapping(self) !== null;","}","");
      continue;
    }
    const total=name==="to_hir_binop",ty=total?"hir.BinOpKind":"BinOp";
    select(f.body,total?"match self{":"Some(match self{");
    if(total)out.push("export const "+name+" = arms<BinOp, hir.BinOpKind>([");
    else out.push("export function "+name+"(self: BinOp): Option<BinOp> {","    return match(self, [");
    const pairs=matchArms(f.body.slice(f.body.indexOf("{")+1,total?-1:-2));
    if(total){
      const valid=pairs.filter(p=>p.value.join("")!=="{unreachable!()}");
      source.push([...f.head,"{","match","self","{",...valid.flatMap(p=>p.tokens),"}","}"].join(" "));
    }
    for(const {pattern,value} of pairs){
      if(value.join("")==="{unreachable!()}")continue;
      if(pattern[0]==="_" && value.join("")==="returnNone")continue;
      const keys=pattern.join("").replaceAll("::",".").split("|");
      const result=value.join("").replaceAll("::",".");
      if(keys.some(v=>!/^BinOp\.\w+$/.test(v)) || !result.startsWith(ty+".") || !/^\w+(\.\w+)+$/.test(result))throw SyntaxError(name);
      if(total)out.push("    [["+keys.join(", ")+"], "+result+"],");
      else if(keys.length===1)out.push("        "+keys[0]+", "+result+",");
      else throw SyntaxError(name);
    }
    out.push(total?"]);":"    ]);\n}","");
  }
  source.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await mirStatementFragment()]);

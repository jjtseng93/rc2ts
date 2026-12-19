import {item,matchArms} from "./fragment";
import {irTypes} from "./ir-types";
import {projection,select,upstream,writeFragments} from "./projection";

export async function mirStatementFragment(input?:string){
  const file="rustc_middle/src/mir/statement",t=await upstream(file,input);
  const source=[select(t,"use super::*;").join(" ")];
  const out=['import { SourceInfo, StmtDebugInfos, StatementKind, BinOp, hir, arms, match, Option, Ty, TyCtxt, assert_eq } from "../../../../src/mir-statement";',""];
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
  const result=item(ops.body,"fn","ty");
  const arms=matchArms(result.body.slice(3,-1));
  select(result.body,"match self{");
  source.push([...result.head,"{","match","self","{"].join(" "));
  out.push("export function ty<tcx>(self: BinOp, tcx: TyCtxt<tcx>, lhs_ty: Ty<tcx>, rhs_ty: Ty<tcx>): Ty<tcx> {");
  for(const {pattern,value,tokens} of arms){
    if(pattern.join("")==="&BinOp::Cmp")continue;
    const keys=pattern.join("").split("|");
    if(!keys.every(key=>/^&BinOp::\w+$/.test(key)))throw SyntaxError("BinOp::ty");
    source.push(tokens.join(" "));
    out.push("    if (["+keys.map(key=>key.slice(1).replace("::",".")).join(", ")+"].includes(self)) {");
    let expr=value.slice(1,-1).join("");
    const assertion="assert_eq!(lhs_ty,rhs_ty);";
    if(expr.startsWith(assertion)){
      out.push("        assert_eq(lhs_ty, rhs_ty);");
      expr=expr.slice(assertion.length);
    }
    if(expr==="lhs_ty")out.push("        return lhs_ty;");
    else if(expr==="Ty::new_tup(tcx,&[lhs_ty,tcx.types.bool])")out.push("        return Ty.new_tup(lhs_ty, tcx.types.bool);");
    else if(expr==="tcx.types.bool")out.push('        return tcx.types.bool;');
    else throw SyntaxError("BinOp::ty "+expr);
    out.push("    }");
  }
  out.push("    throw SyntaxError();","}","");
  source.push("} }");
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

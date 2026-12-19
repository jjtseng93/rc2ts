import {methods as implMethods} from "./codegen-fragment";
import {macroUses} from "./mbe-fragment";
import {upstream,select,methods,projection,writeFragments} from "./projection";

export async function statementFragment(input?:string){
  const file="rustc_codegen_ssa/src/mir/statement";
  const t=await upstream(file,input),source=macroUses(t,["FunctionCx","LocalRef"]);
  source.unshift(select(t,"use rustc_middle::mir::{self").join(" ")+" };");
  source.push(select(t,"use crate::traits::*;","impl<'a,'tcx,Bx: BuilderMethods<'a,'tcx>> FunctionCx<'a,'tcx,Bx>{").join(" "));
  const out=[
    'import { mir, FunctionCx as Base, LocalRef, Bx } from "../../../../src/codegen-statement";',
    "", "export class FunctionCx<tcx> extends Base<tcx> {"
  ];
  const method=methods(implMethods(t,"FunctionCx","codegen_statement"),source,out);
  const ranges=[
    "self.codegen_stmt_debuginfos(bx,&statement.debuginfos);self.set_debug_loc(bx,statement.source_info);match statement.kind{",
    "mir::StatementKind::Assign((ref place,ref rvalue))=>{",
    "if let Some(index)=place.as_local(){match self.locals[index]{LocalRef::Place(cg_dest)=>{self.codegen_rvalue(bx,cg_dest,rvalue);","}",
    "LocalRef::PendingOperand=>{let mut operand=self.codegen_rvalue_operand(bx,rvalue);",
    "self.define_local(index,operand);","}","}","}","}"
  ];
  let body=`self.codegen_stmt_debuginfos(bx, statement.debuginfos);
self.set_debug_loc(bx, statement.source_info);
const {tag, data} = statement.kind;
switch (tag) {
    case mir.StatementKind.Assign: {
        let [place, rvalue] = data;
        let index = mir.as_local(place);
        switch (self.locals(index).tag) {
            case LocalRef.Place: {
                let cg_dest = self.locals(index);
                return self.codegen_rvalue(bx, cg_dest, rvalue);
            }
            case LocalRef.PendingOperand: {
                let operand = self.codegen_rvalue_operand(bx, rvalue);
                return self.define_local(index, operand);
            }
        }
    }`;
  for(const kind of ["Live","Dead"]){
    const op="storage_"+kind.toLowerCase();
    ranges.push(`mir::StatementKind::Storage${kind}(local)=>{if let LocalRef::Place(cg_place)=self.locals[local]{cg_place.${op}(bx);}`,"}");
    body+=`
    case mir.StatementKind.Storage${kind}: {
        let local = data;
        let cg_place;
        if (LocalRef.Place === (cg_place = self.locals(local)).tag) cg_place.${op}(bx);
        break;
    }`;
  }
  ranges.push("}");
  method("codegen_statement","(bx: Bx, statement: mir.Statement<tcx>)",ranges,body+"\n}");
  source.push("}");
  out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await statementFragment()]);

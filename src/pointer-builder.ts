import {checkedSteps} from "./checked-steps";
import {inside,read} from "./choice-head";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import type {RecordIndex} from "./record-index";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";
import {builderInputs,callbackSignature} from "./pointer-builder-inputs";

export function pointerBuilder(tokens:Row,get:()=>RecordIndex){
  if(!["PointerCheck","BorrowedFieldProjectionMode","ub_checks","StatementKind","LocalDecl"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`pub(super) struct @pass;
    impl<'tcx> crate::MirPass<'tcx> for @pass{
      fn policy(&self,ctx:&crate::PassCtx<'_>)->PassPolicy{PassPolicy::optional(ctx.ub_checks())}
      fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>) @@run
    }
    ${callbackSignature}`)}));
  const steps=inside(a.body),run=inside(a.run),exclude=run[0]==="let";
  const route=read(run,(exclude?"let @excluded=[tcx.types.bool,tcx.types.i8,tcx.types.u8];":"")+
    "check_pointers(tcx,body,&"+(exclude?"@excluded":"[]")+",@build,BorrowedFieldProjectionMode::@mode,);",a);
  Object.assign(a,route);
  for(const k of ["pass","build","context","mode"])need(typeName(a[k][0])===a[k][0],"invalid pointer callback name");
  const extra=steps.includes("Scalar")?"Align,":"";
  const ctx=steps.includes("Scalar")?",Scalar":"";
  const skip=()=>exclude?emit`${notes(8,"let","excluded")}        let @excluded = [tcx.types.bool,tcx.types.i8,tcx.types.u8];\n`:"";
  const excludeArg=exclude?a.excluded[0]:"[]";
  const code=emit`${notes(0,"pub")}export class @pass<tcx> extends crate.MirPass<tcx,Body<tcx>> {
    readonly type_name="@pass";
    policy<S>(ctx:Checked<S>):PassPolicy {
${notes(8,"PassPolicy","::")}        return PassPolicy.optional(ctx.deref().ub_checks());
    }
    run_pass(tcx:TyCtxt<tcx>,body:Body<tcx>){
${skip()}${notes(8,"check_pointers","(")}        check_pointers(tcx,body,${excludeArg},builder("@build"),BorrowedFieldProjectionMode.@mode);
    }
}

${notes(0,"fn","build")}function @build<tcx>(
    tcx:TyCtxt<tcx>,pointer:Place<tcx>,pointee_ty:Ty<tcx>,@context:PlaceContext,
    local_decls:IndexVec<Local,LocalDecl<tcx>>,stmts:ThinVec<Statement<tcx>>,source_info:SourceInfo,
):PointerCheck<tcx>{
    let {Ty,ConstValue,Const${ctx}} = tcx;
${indent(checkedSteps(steps,a.context[0],notes))}
}
Callbacks.@build=@build;
`+notes(0);
  const {api,base,checks,callbacks}=builderInputs(get(),d,a.mode[0],steps,a.build[0]);
  const borrow=steps.includes("MutatingUseContext")?"MutatingUseContext, NonMutatingUseContext, ":"";
  const unary=steps.includes("UnOp")?"UnOp, ":"";
  return emit`import {builder,Callbacks} from "${callbacks}";
import { ${extra}LangItem, ThinVec, IndexVec, ${borrow}PlaceContext, Ty, TyCtxt, Body, Place, Local, LocalDecl, Statement, SourceInfo, None, Operand, Rvalue, CastKind, Pair, StatementKind, BinOp, ${unary}AssertKind, Checked, into } from "${api}";
import { PassPolicy } from "${base}";
import * as crate from "${base}";
import { BorrowedFieldProjectionMode, PointerCheck, check_pointers } from "${checks}";

`+code;
}

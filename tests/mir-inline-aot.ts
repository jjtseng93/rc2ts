import {CheckForceInline} from "../output/rustc_mir_transform/src/check_inline";
import type {Body,TyCtxt,DefId,ty,TerminatorKind,diagnostics} from "../output/rustc_mir_transform/src/@check_inline";
import type {Span} from "../output/rustc_middle/src/mir/mod.walk";
import {InlineAttr,AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import {COLD,NEVER_UNWIND} from "../output/rustc_middle/src/middle/codegen_fn_attrs.CodegenFnAttrFlags.flags";

const lint=new CheckForceInline<never>();
const span={lo:5} as Span & {lo:number},callee={lo:8} as Span & {lo:number};
export function runValidation(mode:number){
  const errors:diagnostics.InvalidForceInline[]=[],trace:string[]=[];
  const id:DefId<never>={
    is_local(){trace.push("local");return mode!==1;},
    get_attrs(){
      trace.push("attrs");
      return mode===3?[{tag:1},{tag:0,v0:AttributeKind.RustcNoMirInline}]:[{tag:2}];
    },
  };
  const variadic={c_variadic(){trace.push("variadic");return mode===4||mode===5;}};
  const kind:ty.TyKind=mode===5||mode===6
    ? {tag:"Closure",args:{as_closure(){trace.push("closure");return {sig(){return variadic;}};}}}
    : mode===7?{tag:"Bool"}:{tag:"FnDef"};
  const flags=mode===7||mode===5?COLD|NEVER_UNWIND:NEVER_UNWIND;
  const attrs:ReturnType<TyCtxt<never>["codegen_fn_attrs"]>={inline:mode===2?InlineAttr.Always:InlineAttr.Force({attr_span:span,reason:null}),
    flags:{contains(flag){trace.push("flags");return (flags&flag)===flag;}}};
  const cx:TyCtxt<never>={
    hir_body_owner_kind(){trace.push("owner");return {is_fn_or_closure(){return mode!==0;}};},
    codegen_fn_attrs(){
      trace.push("codegen");
      return attrs;
    },
    type_of(){trace.push("type");return {instantiate_identity(){return {skip_norm_wip(){return {kind(){return kind;}};}};}};},
    fn_sig(){trace.push("sig");return {instantiate_identity(){return {skip_norm_wip(){return variadic;}};}};},
    intrinsic(){trace.push("intrinsic");return mode===6?null:{must_be_overridden:mode===8};},
    def_span(){return callee;},
    def_path_str(){return "外層::函式🦀";},
    dcx(){return {emit_err(error){errors.push(error);}};},
  };
  const kinds:TerminatorKind[]=[{tag:"Goto"},{tag:mode===6||mode===10?"Return":"TailCall"},{tag:"Unreachable"}];
  const body:Body<never>={
    source:{def_id(){return id;}},
    basic_blocks:{iter(){trace.push("body");return {any(f){
      for(const kind of kinds){
        trace.push(kind.tag);
        if(f({terminator:{kind}}))return true;
      }
      return false;
    }};}},
  };
  lint.run_lint(cx,body);
  for(const e of errors)if(e.attr_span!==span||e.callee_span!==callee||e.callee!=="外層::函式🦀")throw Error("wrong callee");
  return {name:lint.name(),trace,errors};
}

if(import.meta.main){
  for(let i=0;i<=10;i++){
    const out=runValidation(i);
    console.log(out.name,out.trace.join(","),out.errors.length?out.errors[0].reason:"ok");
  }
}

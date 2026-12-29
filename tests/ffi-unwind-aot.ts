import {provide} from "../output/rustc_mir_transform/src/ffi_unwind_calls";
import {FFI_UNWIND_CALLS,PanicStrategy as P,type TyCtxt,type Providers,type Diagnostic} from "../output/rustc_mir_transform/src/ffi_unwind_calls.api";
import {Procedure,Exit,Context,abi,owner,run} from "./unwind-aot";
import type {HirId} from "types/rustc_hir";

export function proc(name:string,tag="FnDef"){return new Procedure(abi(name),tag);}
const local={to_def_id(){return owner;}};
const lintRoot={} as HirId;
class Scope{
  get local_data(){return this;}
  as_ref(){return this;}
  unwrap_crate_local(){return {lint_root:lintRoot};}
}
interface Block{is_cleanup:boolean;terminator:Exit}
class Guard{
  get source_scopes(){return this;}
  readonly scopes=[new Scope(),new Scope(),new Scope(),new Scope(),new Scope()];
  at(i:number){
    if((i>>>0)!==i||i>=this.scopes.length)throw RangeError("scope");
    return this.scopes[i];
  }
  constructor(readonly cx:QueryContext){}
  get basic_blocks(){return this;}
  iter(){return this.cx.blocks;}
  [Symbol.dispose](){this.cx.borrows--;}
}
export class QueryContext extends Context{
  blocks:Block[]=[];
  lints:Diagnostic[]=[];
  borrows=0;
  checked=0;
  intrinsic=false;
  runtime=false;
  providers={} as Providers;
  constructor(){
    super(proc("Rust"));
    provide(this.providers);
  }
  add(terminator:Exit,is_cleanup=false){
    this.blocks.push({terminator,is_cleanup});
  }
  def_span(){return 43n;}
  is_intrinsic_that_must_be_overridden(){return this.intrinsic;}
  mir_built(id:typeof local){
    if(id!==local)throw Error("unknown local");
    return this;
  }
  borrow(){this.borrows++;return new Guard(this);}
  emit_node_span_lint(key:typeof FFI_UNWIND_CALLS,id:HirId,span:bigint,diag:Diagnostic){
    if(this.borrows!==1||key!==FFI_UNWIND_CALLS||id!==lintRoot||span!==31n||diag.span!==span||diag.message!==diag.label)
      throw Error("unexpected lint metadata");
    this.lints.push(diag);
  }
  hir_body_owners(){return [local];}
  is_panic_runtime(krate:number){
    if(krate!==0)throw Error("foreign runtime");
    return this.runtime;
  }
  has_ffi_unwind_calls(id=local){
    this.checked++;
    return this.providers.has_ffi_unwind_calls(this as unknown as TyCtxt,id);
  }
  required(){
    return this.providers.required_panic_strategy(this as unknown as TyCtxt,{tag:"LocalCrate"});
  }
}
export function query(){
  const cx=new QueryContext();
  cx.foreign=true;
  const call=new Exit("Call",undefined,proc("C-unwind"));
  cx.add(new Exit("InlineAsm",undefined,undefined,256),true);
  cx.add(new Exit("InlineAsm"));
  cx.add(new Exit("InlineAsm",undefined,undefined,256));
  cx.add(new Exit("Call",undefined,proc("rust-cold")));
  cx.add(new Exit("Call",undefined,proc("C")));
  cx.add(new Exit("Call",undefined,proc("C-unwind","FnPtr")));
  cx.add(call);
  cx.add(new Exit("Return"));
  if(cx.required()!==P.Unwind||cx.checked!==1||cx.borrows!==0)throw Error("missing panic strategy");
  if(run(cx,call).action.tag!=="Continue")throw Error("unexpected barrier");
  const jump=new Exit("Goto");
  if(run(cx,jump,true).len!==1||jump.kind.tag!=="Return")throw Error("fold");
  return cx;
}
if(import.meta.main){
  const cx=query();
  for(const lint of cx.lints)console.log(lint.message);
  cx.panic=P.ImmediateAbort;
  if(cx.required()!==P.ImmediateAbort||cx.checked!==1)throw Error("abort");
}

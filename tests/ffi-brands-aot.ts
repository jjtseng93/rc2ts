import {ptr,PhantomData} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded.imports";
import {Module,wrap_llcx,wrap_llmod,Type,Value,FunctionSignature} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded";
import {TypeKind} from "../output/rustc_codegen_llvm/src/llvm/ffi.TypeKind.raw";
import {Debug} from "../output/rustc_codegen_llvm/src/value";
import {LLVMRustStringWriteImpl as write,RustString} from "../output/rustc_llvm/src/lib";
import type {fmt} from "../src/compat";

type Reject<T extends false>=T;
type _lifetimes=Reject<Type<"a"> extends Type<string>?true:false>;
type _brands=Reject<ptr.Handle<"Value"> extends ptr.Handle<"Type">?true:false>;

const encoder=new TextEncoder();
function send(s:RustString,text:string){
  const bytes=TextEncoder.prototype.encode.call(encoder,text);
  write(s,bytes,bytes.length);
}

export class Descriptor implements ptr.Handle<"Type">{
  queries=0;
  readonly kind="Type";
  readonly address={};
  constructor(public code:number){}
  LLVMGetTypeKind<T>(ty:Type<T>){
    if(ty.llty_raw!==this)throw Error("unexpected type");
    this.queries++;
    return this.code;
  }
  LLVMRustWriteTypeToString<T>(ty:Type<T>,s:RustString){
    if(ty.llty_raw!==this)throw Error("wrong type");
    send(s,"i8 (");
    send(s,"ptr)");
  }
}

export class Operand implements ptr.Handle<"Value">{
  readonly kind="Value";
  readonly address={};
  constructor(public invalid=false){}
  LLVMRustWriteValueToString<T>(self:Value<T>,s:RustString){
    if(self.llval_raw!==this)throw Error("wrong operand");
    if(this.invalid)write(s,Uint8Array.of(255),1);
    else send(s,"@中文🦀");
  }
}

export class Out {
  text="";
  constructor(readonly fail=false){}
  write_str(value:string):fmt.Result{
    if(this.fail)return {ok:false,error:Error("output failed")};
    this.text+=value;
    return {ok:true,value:undefined};
  }
}

export function verify(){
  const cx=new ptr.Handle("Context",{}),raw=new ptr.Handle("Module",{});
  const context=wrap_llcx<"region">(cx),module=wrap_llmod(context,raw);
  if(context.llcx_raw!==cx||Module.llmod_raw(module)!==raw)throw Error("pointer mismatch");
  const d=new Descriptor(TypeKind.Integer);
  const ty:Type<"region">={llty_raw:d,_invariant_ll:PhantomData};
  if(FunctionSignature.from_type(ty)!==null)throw Error("not a function");
  d.code=TypeKind.Function;
  const sig=FunctionSignature.from_type(ty);
  if(!sig||sig[0]!==ty||d.queries!==2)throw Error("signature conversion");
  const f=new Out();
  if(!FunctionSignature.fmt(sig,f).ok)throw Error("formatting type failed");
  const val:Value<"region">={llval_raw:new Operand(),_invariant_ll:PhantomData};
  if(!Debug.fmt(val,f).ok)throw Error("formatting value failed");
  if(Debug.fmt(val,new Out(true)).ok)throw Error("formatter error discarded");
  d.code=15;
  let rejected=false;
  try{FunctionSignature.from_type(ty);}catch{rejected=true;}
  if(!rejected)throw Error("unknown kind accepted");
  const invalid:Value<"region">={llval_raw:new Operand(true),_invariant_ll:PhantomData};
  rejected=false;
  try{Debug.fmt(invalid,f);}catch{rejected=true;}
  if(!rejected)throw Error("non-UTF-8 value accepted");
  return f.text;
}
if(import.meta.main)console.log(verify());

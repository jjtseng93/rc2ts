import {DIBuilder,DIBuilderBox} from "../output/rustc_codegen_llvm/src/debuginfo/di_builder";
import {llvm,Slice,str} from "../output/rustc_codegen_llvm/src/debuginfo/di_builder.ffi";
import {wrap_llmod,wrap_llcx,type Module,type Value} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded";
import {ptr,PhantomData} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded.imports";
import {MD_dbg,type MetadataKindId} from "../output/rustc_codegen_llvm/src/llvm/metadata_kind";
import {Align} from "../output/rustc_abi/src/lib.scalars";

class Tag extends llvm.Metadata {constructor(readonly id:number){super();}}
class ValueRef implements ptr.Handle<"Value">{
  readonly kind="Value";
  readonly address={};
  LLVMRustWriteValueToString():never{throw Error("unexpected value formatting");}
}
const decoder=new TextDecoder();
class Builder extends DIBuilder<void>{}
export const moduleHandle=wrap_llmod(wrap_llcx<void>(new ptr.Handle("Context",{})),new ptr.Handle("Module",{}));
const value:Value<void>={llval_raw:new ValueRef(),_invariant_ll:PhantomData};
const scope=new Tag(1),file=new Tag(2),ty=new Tag(3),decl=new Tag(4),expr=new Tag(5),globalTag=new Tag(6);

export class Calls implements llvm<void>{
  readonly FALSE=0;
  readonly namespaces:{name:string;parent:llvm.Metadata|null;result:llvm.Metadata}[]=[];
  LLVMDIBuilderGetOrCreateArray(builder:DIBuilder<void>,data:readonly (llvm.Metadata|null)[],count:number){
    if(builder!==this.builder||data.length!==count)throw Error("wrong metadata array");
    if(count!==0&&(count!==2||data[0]!==this.namespaces[3]?.result||data[1]!==null))throw Error("wrong metadata pointer");
    return new Tag(count);
  }
  LLVMDIBuilderCreateNameSpace(builder:DIBuilder<void>,parent:llvm.Metadata|null,bytes:Uint8Array,n:number,exported:0|1){
    if(builder!==this.builder||bytes.length!==n||exported!==0)throw Error("wrong namespace metadata");
    const name=TextDecoder.prototype.decode.call(decoder,bytes),result=new Tag(this.namespaces.length);
    this.namespaces.push({name,parent,result});
    return result;
  }
  trace="";
  fail=false;
  disposeFailure=false;
  builder=new Builder(this);
  LLVMCreateDIBuilder(module:Module<void>){
    if(module!==moduleHandle)throw Error("wrong module");
    this.trace+="C";
    return this.fail?null:this.builder;
  }
  LLVMDisposeDIBuilder(builder:DIBuilder<void>){
    if(builder!==this.builder)throw Error("wrong builder");
    this.trace+="D";
    if(this.disposeFailure)throw Error("release failed");
  }
  LLVMDIBuilderCreateExpression(builder:DIBuilder<void>,ops:BigUint64Array,count:number){
    if(builder!==this.builder||count!==ops.length)throw Error("bad op slice");
    if(count!==0&&(count!==2||BigUint64Array.prototype.join.call(ops,",")!=="3,18446744073709551615"))throw Error("truncated op");
    this.trace+=count===0?"E":"O";
    return expr;
  }
  LLVMDIBuilderCreateGlobalVariableExpression(builder:DIBuilder<void>,parent:llvm.Metadata|null,
    name:Uint8Array,len:number,linkage:Uint8Array,linkLen:number,f:llvm.Metadata,line:number,
    t:llvm.Metadata,local:number,expression:llvm.Metadata,d:llvm.Metadata|null,align:number){
    if(builder!==this.builder||len!==7||name.length!==len||linkLen!==6||linkage.length!==linkLen||
      TextDecoder.prototype.decode.call(decoder,name)!=="測🦀"||TextDecoder.prototype.decode.call(decoder,linkage)!=="a\0🦀")throw Error("UTF-8 lengths");
    if(f!==file||t!==ty||line!==42||expression!==expr)throw Error("metadata");
    if(local!==0&&local!==1)throw Error("native bool");
    if(local===1?(align!==64||parent!==scope||d!==decl):(align!==0||parent!==null||d!==null))throw Error("alignment");
    this.trace+="V";
    return globalTag;
  }
  LLVMGlobalSetMetadata(v:Value<void>,id:MetadataKindId,md:llvm.Metadata){
    if(v!==value||id!==MD_dbg||id!==0||md!==globalTag)throw Error("global");
    this.trace+="G";
  }
}
function exercise(){
  const api=new Calls();
  {
    using owner=DIBuilderBox.new(moduleHandle,api);
    const builder=owner.as_ref();
    if(builder!==api.builder||builder.as_di_builder()!==builder)throw Error("view");
    if(builder.create_expression(new Slice([3n,0xffff_ffff_ffff_ffffn]))!==expr)throw Error("ops");
    const name=new str("測🦀"),linkage=new str("a\0🦀");
    if(builder.create_static_variable(scope,name,linkage,file,42,ty,true,value,decl,Align.EIGHT)!==globalTag)
      throw Error("static");
    builder.create_static_variable(null,name,linkage,file,42,ty,false,value,null,null);
    builder.create_static_variable(null,name,linkage,file,42,ty,false,value,null,Align.MAX);
  }
  if(api.trace!=="COEVGEVGEVGD")throw Error("lifetime "+api.trace);
}
exercise();

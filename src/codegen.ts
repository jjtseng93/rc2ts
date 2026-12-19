import {Signature} from "./scalar";
import {panic_function} from "../output/rustc_middle/src/mir/terminator.partial";
import type {LangItem} from "./mir-terminator";
import {SBuilder} from "../output/rustc_codegen_llvm/src/builder.partial";
import type {BasicBlock,Value,FunctionSignature} from "./llvm";
import {GenericCx} from "./llvm";
import type {Span,Terminator,SourceInfo,UnrollAttr} from "./mir-cfg";
import type {Operand,Place} from "../output/rustc_middle/src/mir/syntax.partial";
import type {Builder} from "../output/rustc_mir_build/src/builder/expr/into.partial";
import {RvalueData} from "./mir";
import {Constant,Move,Copy,LocalPlace,BinOp,UnOp,IndexVec} from "./mir-values";
import {Ty as MirTy} from "./mir-statement";
import {ty} from "../output/rustc_middle/src/mir/statement.partial";
import {OperandRef,OperandValue,PlaceRef} from "./codegen-value";
import {writeFormatted} from "./fmt";
import {ByteSymbol} from "./format-bytes";
import {Layout,llvmFloat,type Immediate,type Signedness} from "./llvm-scalar";
export {Signedness,OverflowOp} from "./llvm-scalar";
export * from "./codegen-value";
export {SBuilder};
export {overflowing_to_wrapping} from "../output/rustc_middle/src/mir/statement.partial";
export * as base from "../output/rustc_codegen_ssa/src/base.partial";
export type Ty<tcx>=Layout;
export const Ty=MirTy;
export declare namespace abi{type Scalar=import("./llvm-scalar").ScalarAbi}
export const mir={
  BinOp,UnOp,ty,
  // Keep each MIR payload concrete across the generic BlockAnd boundary.
  check<T>(value:mir.Rvalue<T>):mir.Rvalue<T>{
    if(!(value instanceof RvalueData))throw Error();
    return value;
  },
  fields<T>(value:IndexVec<number,Operand<T>>){
    if(!(value instanceof IndexVec))throw TypeError("expected MIR fields");
    return value.raw;
  },
  Rvalue:{Use:"Use",Cast:"Cast",BinaryOp:"BinaryOp",UnaryOp:"UnaryOp",Aggregate:"Aggregate"} as const,
  StatementKind:{Assign:"Assign",StorageLive:"StorageLive",StorageDead:"StorageDead"} as const,
  as_local<T>(place:Place<T>){
    if(!(place instanceof LocalPlace) || place.projection.length)throw Error("expected a local");
    return place.local;
  }
};
export {Move};
export type {Value,Span,UnrollAttr};
export type {Spanned,Option,bool} from "./mir";
export declare namespace mir{
  type Rvalue<T>=import("./mir").Rvalue<T>;
  type BinOp=import("./mir-values").BinOp;
  type Statement<T>=import("./mir").Statement<T>;
  type BasicBlock=number;
  type Terminator<T>=import("./mir").Terminator<T>;
  type Operand<T>=import("../output/rustc_middle/src/mir/syntax.partial").Operand<T>;
  type Place<T>=import("../output/rustc_middle/src/mir/syntax.partial").Place<T>;
  type SwitchTargets=import("./mir").SwitchTargets;
  type AssertMessage<T>=import("../output/rustc_middle/src/mir/syntax.partial").AssertMessage<T>;
  type UnwindAction=import("../output/rustc_middle/src/mir/syntax.partial").UnwindAction;
}
export type Size=number;
export type ReturnSlot="Direct";
export type ReturnDest=number;
export enum PassMode{Ignore,Indirect,Direct}
export enum CachedLlbb{None,Skip,Some}
type Ret={mode:PassMode,ty:string};
export type FnAbi={args:string[],ret:Ret,conv:string};
export type Instance=string;
const format="core::fmt::Arguments::from_str",newArgs="core::fmt::Arguments::new";
const print="std::io::stdio::_print",eprint="std::io::stdio::_eprint";
export const Instance={
  expect_resolve(value:OperandRef,span:Span):Instance{
    const callee=value.immediate().text;
    if(callee.startsWith('crate::') || callee===format || callee===newArgs || callee===print || callee===eprint)return callee;
    throw SyntaxError("unsupported callee at "+span.lo);
  }
};
export declare namespace Bx{
  type BasicBlock=import("./llvm").BasicBlock;
  type Value=Immediate;
  type Type=string;
}
export class Bx{
  constructor(readonly inner:SBuilder){}
  static build(cx:GenericCx,llbb:BasicBlock){return new Bx(SBuilder.build(cx,llbb));}
  cx(){return this.inner.cx;}
  tcx(){return this.inner.cx;}
  intcast(imm:Immediate,ty:string,signedness:Signedness){
    // MIR shift checks only reinterpret signed RHS bits at the same width.
    if(imm.ty!==ty)throw TypeError("unsupported integer width change");
    return imm;
  }
  fn_abi_of_instance(instance:Instance):FnAbi{
    const sig=this.cx().signatures.get(instance);
    if(sig instanceof Signature)return {conv:"Rust",args:sig.inputs,ret:{mode:sig.output==="()"?PassMode.Ignore:PassMode.Direct,ty:sig.output}};
    if(instance===newArgs)return {conv:"Rust",args:["&[u8]","tuple"],ret:{mode:PassMode.Direct,ty:"core::fmt::Arguments"}};
    const ty=instance===format?"core::fmt::Arguments":"()";
    return {conv:"Rust",args:[instance===format?"&str":"core::fmt::Arguments"],ret:{mode:ty==="()"?PassMode.Ignore:PassMode.Direct,ty}};
  }
  fn_decl_backend_type(abi:FnAbi):FunctionSignature{
    return {result:abi.ret.mode===PassMode.Ignore?"void":this.cx().layout_of(abi.ret.ty).immediate,
      params:abi.args.map(t=>this.cx().layout_of(t).immediate)};
  }
  get_fn_addr(instance:Instance){if(instance==='crate::main')return '@rust_main';return '@"'+instance+'"';}
  call(ty:FunctionSignature,attrs:null,abi:FnAbi,ptr:Value,slot:ReturnSlot,args:OperandRef[],funclet:null,instance:Instance):OperandRef{
    const layout=this.cx().layout_of(abi.ret.ty);
    if(ptr==="@panic"){
      const text="thread 'main' panicked at byte "+args[0].immediate().text+":\n"+instance+"\n";
      const slice=this.cx().llmod.const_str(text);
      this.inner.call({result:"void",params:["i32","%slice"]},"@write_slice",["2",slice],null);
      this.inner.call({result:"void",params:["i32"]},"@exit",["101"],null);
      return OperandRef.immediate(layout,"");
    }
    if(instance===newArgs){
      const template=args[0].val.template;
      if(!template)throw TypeError("missing format template");
      return new OperandRef(OperandValue.aggregate(template,args[1].val.fields),layout);
    }
    if(instance.startsWith("crate::"))
      return OperandRef.immediate(layout,this.inner.call(ty,ptr,args.map(a=>a.immediate().text),funclet));
    const arg=args[0];
    if(arg.val.template){
      writeFormatted(this.inner,instance===eprint,arg);
      return OperandRef.immediate(layout,"");
    }
    return OperandRef.immediate(layout,this.inner.call(ty,ptr,[arg.immediate().text],funclet));
  }
  append_sibling_block(name:string){return this.inner.append_sibling_block(name+this.inner.cx.llmod.blocks.length);}
  switch_to_block(block:BasicBlock){this.inner.switch_to_block(block);}
  cond_br(value:Value,yes:BasicBlock,no:BasicBlock){this.inner.cond_br(value,yes,no);}
  cond_br_with_expect(value:Value,yes:BasicBlock,no:BasicBlock,expect:null){this.inner.cond_br(value,yes,no);}
  br_with_attrs(target:BasicBlock,attrs:UnrollAttr[]){this.inner.br(target);}
  lifetime_end(tmp:Value,size:Size){throw Error("unexpected temporary");}
  ret(value:Immediate){this.inner.ret(value.typed());}
  ret_void(){this.inner.ret_void();}
  unreachable(){this.inner.unreachable();}
}
class Successors{
  constructor(private target:number|null){}
  next(){const value=new Successors(this.target);this.target=null;return value;}
  unwrap(){if(this.target===null)throw Error("missing successor");return this.target;}
  is_some(){return this.target!==null;}
  is_none(){return this.target===null;}
}
export class Base<tcx>{
  readonly cx=new GenericCx();
  readonly fn_abi={ret:{mode:PassMode.Ignore as PassMode}};
  readonly cached_llbbs=new Map<number,CachedLlbb>();
  readonly predecessors=new Map<number,number>();
  private readonly blocks=new Map<number,BasicBlock>();
  private readonly places:PlaceRef[]=[];
  private span:Span|null=null;
  constructor(readonly mir:ReturnType<Builder<tcx>["build"]>){
    this.cx.signatures=mir.signatures;
    if(mir.local_decls[0]!=="()")this.fn_abi.ret.mode=PassMode.Direct;
    const bx=SBuilder.with_cx(this.cx);
    for(const ty of mir.local_decls)this.places.push(new PlaceRef(this.cx.layout_of(ty),bx));
    let bb=0;
    for(const data of mir.basic_blocks.raw){
      const kind=data.terminator.kind;
      if(data.is_cleanup || (kind.tag==="Call" && kind.unwind.tag!=="Continue"))throw SyntaxError("unsupported unwind");
      if(kind.tag==="SwitchInt"){
        for(const target of kind.targets.targets)this.record_edge(bb,target);
      }
      if(kind.tag==="Call" || kind.tag==="Goto" || kind.tag==="Assert"){
        const target=kind.target;
        if(target!==null)this.record_edge(bb,target);
      }
      this.cached_llbbs.set(bb++,CachedLlbb.None);
    }
  }
  get symbol(){return this.mir.functionName==="main"?"@rust_main":'@"crate::'+this.mir.functionName+'"';}
  get signature():FunctionSignature{
    const sig=this.mir.signatures.get("crate::"+this.mir.functionName);
    return {result:this.cx.layout_of(this.mir.local_decls[0]).immediate||"void",
      params:sig instanceof Signature?sig.inputs.map(t=>this.cx.layout_of(t).immediate):[]};
  }
  initArguments(){
    const params=this.signature.params;
    if(!params.length)return;
    const bx=Bx.build(this.cx,this.llbb(0));
    for(let i=0;i<params.length;i++){
      const place=this.locals(i+1);
      OperandRef.immediate(place.layout,"%arg"+i).store_with_annotation(bx,place);
    }
  }
  private record_edge(bb:number,target:number){
    if(target<0 || target>=this.mir.basic_blocks.raw.length)throw SyntaxError("invalid MIR edge");
    this.predecessors.set(target,target<=bb || this.predecessors.has(target)?-1:bb);
  }
  get_caller_location(bx:Bx,info:SourceInfo){return OperandRef.immediate(this.cx.layout_of("usize"),String(info.span.lo));}
  panic_function(msg:mir.AssertMessage<tcx>){return panic_function(msg);}
  build_langcall(bx:Bx,span:Span,lang_item:LangItem){
    const fn_abi:FnAbi={conv:"Rust",args:["location"],ret:{mode:PassMode.Ignore,ty:"!"}};
    return {fn_abi,llfn:"@panic",instance:lang_item};
  }
  llbb(bb:number){
    let block=this.blocks.get(bb);
    if(!block){
      block=SBuilder.append_block(this.cx,this.symbol,"bb"+bb);
      this.blocks.set(bb,block);
      this.cached_llbbs.set(bb,CachedLlbb.Some);
    }
    return block;
  }
  llbb_characteristics(bb:number,target:number){return {needs_landing_pad:false,is_cleanupret:false};}
  successors(term:Terminator<tcx>){
    const k=term.kind;
    return new Successors(k.tag==="Call" || k.tag==="Goto"?k.target:null);
  }
  set_debug_loc(bx:Bx,info:SourceInfo){this.span=info.span;}
  codegen_stmt_debuginfos(bx:Bx,infos:never[]){if(infos.length)throw Error("unsupported debug info");}
  locals(n:number){
    if(Number(n)<0)throw RangeError("invalid MIR local");
    const loc=this.places.at(Number(n));
    if(!(loc instanceof PlaceRef))throw RangeError("invalid MIR local");
    return loc;
  }
  define_local(index:number,operand:OperandRef){
    const dest=this.locals(index);
    if(dest.ptr || dest.layout.ty!==operand.layout.ty)throw TypeError("invalid MIR definition of "+dest.layout.ty+" with "+operand.layout.ty);
    if(dest.operand && dest.layout.ty!=="()")throw Error("duplicate MIR definition");
    dest.operand=operand;
  }
  codegen_operand(bx:Bx,operand:Operand<tcx>):OperandRef{
    if(operand instanceof Constant){
      const {ty,value}=operand.data.const_;
      const layout=this.cx.layout_of(ty);
      if(value===null)return OperandRef.immediate(layout,ty);
      if(value instanceof ByteSymbol)return new OperandRef(OperandValue.aggregate(value.view(),[]),layout);
      if(typeof value!=="string")throw TypeError("invalid constant");
      if(ty==="&str")return OperandRef.immediate(layout,this.cx.llmod.const_str(value));
      if(layout.is_floating_point())return OperandRef.immediate(layout,llvmFloat(value,layout.scalar.width));
      if(layout.scalar.width)return OperandRef.immediate(layout,value);
    }
    if(operand instanceof Move)return this.codegen_consume(bx,operand.data);
    if(operand instanceof Copy)return this.codegen_consume(bx,operand.data);
    throw TypeError("unsupported operand at "+this.span?.lo);
  }
  codegen_consume(bx:Bx,place:Place<tcx>):OperandRef{
    if(!(place instanceof LocalPlace))throw TypeError("invalid MIR place");
    const value=this.locals(place.local).load(bx);
    if(place.projection.length===0)return value;
    const field=place.projection[0];
    if(place.projection.length===1)return value.field(field.index,field.ty);
    throw SyntaxError("unsupported projection at "+this.span?.lo);
  }
  make_return_dest(bx:Bx,destination:Place<tcx>,ret:Ret){
    const idx=Number(destination.local);
    if(idx<0 || idx>=this.mir.local_decls.length || destination.projection.length || this.mir.local_decls[idx]!==ret.ty)throw Error("return type");
    return {return_dest:destination.local,return_slot:"Direct" as const};
  }
  store_return(bx:Bx,dest:number,ret:Ret,result:OperandRef){
    if(ret.mode!==PassMode.Ignore){
      const place=this.locals(dest);
      if(place.ptr)result.store_with_annotation(bx,place);
      else this.define_local(dest,result);
    }
  }
  codegen_argument(bx:Bx,conv:string,op:OperandRef,by_move:boolean,args:OperandRef[],ty:string,ends:[Value,Size][]){
    if(op.layout.ty!==ty && !(ty==="&[u8]" && op.layout.ty.startsWith("&[u8; ")))throw TypeError("expected "+ty+", got "+op.layout.ty);
    args.push(op);
  }
}

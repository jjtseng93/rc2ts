import {SBuilder} from "../output/rustc_codegen_llvm/src/builder.partial";
import type {BasicBlock,Value,FunctionSignature} from "./llvm";
import {GenericCx} from "./llvm";
import type {Span,Terminator,SourceInfo,UnrollAttr} from "./mir-cfg";
import type {Operand,Place} from "../output/rustc_middle/src/mir/syntax.partial";
import type {Builder} from "../output/rustc_mir_build/src/builder/expr/into.partial";
import {Constant,Move} from "./mir-builder";
export type {Value,Span,UnrollAttr};
export type {Spanned,Option,bool} from "./mir";
export declare namespace mir{
  type BasicBlock=number;
  type Terminator<T>=import("./mir").Terminator<T>;
  type Operand<T>=import("../output/rustc_middle/src/mir/syntax.partial").Operand<T>;
  type Place<T>=import("../output/rustc_middle/src/mir/syntax.partial").Place<T>;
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
const format="core::fmt::Arguments::from_str",print="std::io::stdio::_print",eprint="std::io::stdio::_eprint";
export const Instance={
  expect_resolve(callee:Value,span:Span):Instance{
    if(callee===format || callee===print || callee===eprint)return callee;
    throw SyntaxError("unsupported callee at "+span.lo);
  }
};
export declare namespace Bx{type BasicBlock=import("./llvm").BasicBlock}
export class Bx{
  constructor(readonly inner:SBuilder){}
  static build(cx:GenericCx,llbb:BasicBlock){return new Bx(SBuilder.build(cx,llbb));}
  fn_abi_of_instance(instance:Instance):FnAbi{
    const ty=instance===format?"core::fmt::Arguments":"()";
    return {conv:"Rust",args:[instance===format?"&str":"core::fmt::Arguments"],ret:{mode:ty==="()"?PassMode.Ignore:PassMode.Direct,ty}};
  }
  fn_decl_backend_type(abi:FnAbi):FunctionSignature{
    return {result:abi.ret.mode===PassMode.Ignore?"void":"%slice",params:["%slice"]};
  }
  get_fn_addr(instance:Instance){return '@"'+instance+'"';}
  call(ty:FunctionSignature,attrs:null,abi:FnAbi,ptr:Value,slot:ReturnSlot,args:Value[],funclet:null,instance:Instance){
    return this.inner.call(ty,ptr,args,funclet);
  }
  br_with_attrs(target:BasicBlock,attrs:UnrollAttr[]){this.inner.br(target);}
  lifetime_end(tmp:Value,size:Size){throw Error("unexpected temporary");}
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
  private readonly locals=new Map<number,Value>();
  private span:Span|null=null;
  constructor(readonly mir:ReturnType<Builder<tcx>["build"]>){
    let bb=0;
    for(const data of mir.basic_blocks.raw){
      const kind=data.terminator.kind;
      if(data.is_cleanup || (kind.tag==="Call" && kind.unwind.tag!=="Continue"))throw SyntaxError("unsupported unwind");
      if(kind.tag==="Call" || kind.tag==="Goto"){
        const target=kind.target;
        if(target!==null){
          if(target<=bb || target>=mir.basic_blocks.raw.length)throw SyntaxError("invalid forward edge");
          this.predecessors.set(target,this.predecessors.has(target)?-1:bb);
        }
      }
      this.cached_llbbs.set(bb++,CachedLlbb.None);
    }
  }
  llbb(bb:number){
    let block=this.blocks.get(bb);
    if(!block){
      block=SBuilder.append_block(this.cx,"@rust_main","bb"+bb);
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
  codegen_statement(bx:Bx,stmt:import("./mir").Statement<tcx>){throw Error("unsupported statement");}
  codegen_stmt_debuginfos(bx:Bx,infos:never[]){if(infos.length)throw Error("unsupported debug info");}
  codegen_operand(bx:Bx,operand:Operand<tcx>):Value{
    if(operand instanceof Constant){
      const value=operand.data.const_;
      if(value.value===null)return String(value.ty);
      if(value.ty==="&str")return this.cx.llmod.const_str(String(value.value));
    }
    if(operand instanceof Move){
      const local=Number(operand.data.local);
      const value=this.locals.get(local);
      if(value===undefined || operand.data.projection.length)throw Error("invalid MIR move");
      this.locals.delete(local);
      return value;
    }
    throw SyntaxError("unsupported operand at "+this.span?.lo);
  }
  make_return_dest(bx:Bx,destination:Place<tcx>,ret:Ret){
    const idx=Number(destination.local);
    if(idx<0 || idx>=this.mir.local_decls.length || destination.projection.length || this.mir.local_decls[idx]!==ret.ty)throw Error("return type");
    return {return_dest:destination.local,return_slot:"Direct" as const};
  }
  store_return(bx:Bx,dest:number,ret:Ret,result:Value){
    if(ret.mode!==PassMode.Ignore)this.locals.set(dest,result);
  }
  codegen_argument(bx:Bx,conv:string,op:Value,by_move:boolean,args:Value[],ty:string,ends:[Value,Size][]){
    if(ty==="&str"?!op.startsWith("{"):ty!=="core::fmt::Arguments" || !by_move || !op.startsWith("%"))throw SyntaxError("argument type");
    args.push(op);
  }
}

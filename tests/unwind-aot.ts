import {StmtDebugInfos} from "../output/rustc_middle/src/mir/statement.api";
import {Vec} from "../src/flow";
import {MultipleReturnTerminators} from "../output/rustc_mir_transform/src/multiple_return_terminators";
import {AbortUnwindingCalls} from "../output/rustc_mir_transform/src/abort_unwinding_calls";
import type {TyCtxt,Body} from "../output/rustc_mir_transform/src/abort_unwinding_calls.api";
import {ExternAbi,PanicStrategy,LangItem,type DefId} from "../output/rustc_middle/src/ty/layout.unwind";
import {fn_can_unwind} from "../output/rustc_middle/src/ty/layout.fn_can_unwind";
import {BasicBlock} from "../output/rustc_mir_transform/src/simplify.imports";
import {BasicBlockData} from "../output/rustc_middle/src/mir";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
import {IndexedRows,Iterator,ThinVec,Arc} from "../src/collections";
import type {UnwindAction} from "../output/rustc_middle/src/mir/syntax.variants.TerminatorKind";

class CallingConvention extends ExternAbi{
  is_rustic_abi(){return ["Rust","RustCall","RustCold","RustPreserveNone","RustTail"].includes(this.row[0]);}
}
export function abi(name:string){
  for(const item of ExternAbi.ALL_VARIANTS)if(item.as_str()===name)return new CallingConvention(item.row);
  throw Error("unknown ABI "+name);
}

class Strategy{
  constructor(readonly tag:PanicStrategy){}
  unwinds(){return this.tag===PanicStrategy.Unwind;}
}
class Flags{
  constructor(public bits:number){}
  contains(mask:number){return !!(this.bits&mask);}
}
export const owner={index:0} as unknown as DefId,callee={index:1} as unknown as DefId;
export class Procedure{
  constructor(readonly convention:ExternAbi,public tag="FnDef"){}
  kind(){return {tag:this.tag,def_id:callee};}
  fn_sig_abi(){return this.convention;}
  skip_binder(){return this;}
  ty(){return this;}
  debug(){return "fn("+this.tag+")";}
}
export function session(panic=PanicStrategy.Unwind,drop=PanicStrategy.Unwind,wasm=false,preserve=false){
    return {
      target:{is_like_wasm:wasm},
      opts:{unstable_opts:{mir_preserve_ub:preserve,panic_in_drop:new Strategy(drop),mir_enable_passes:new Vec<[string,boolean]>([])}},
      panic_strategy(){return new Strategy(panic);}
    };
  }
export class Context{
  never=new Flags(0);
  foreign=false;
  glue=false;
  fnLike=true;
  exceptions=false;
  constructor(public proc:Procedure,public panic=PanicStrategy.Unwind,public drop=PanicStrategy.Unwind,public wasm=false){}
  get sess(){return session(this.panic,this.drop,this.wasm);}
  is_foreign_item(id:DefId){return id===callee&&this.foreign;}
  is_lang_item(id:DefId,item:LangItem){return id===callee&&item===LangItem.DropGlue&&this.glue;}
  codegen_fn_attrs(id:DefId){return {flags:id===callee?this.never:new Flags(0)};}
  type_of(){return this.proc;}
  def_kind(){return this;}
  is_fn_like(){return this.fnLike;}
  asm_target_features(){return this;}
  contains(name:string){return this.exceptions&&name==="exception-handling";}
}
class Place{
  constructor(readonly drop:boolean){}
  ty(){return {ty:this};}
  needs_drop(){return this.drop;}
}
export class Exit{
  source_info={span:31n,scope:4};
  // Keep a single typed slot per terminator. Both passes mutate the
  // discriminant through the same accessor and share the actual CFG.
  current;
  get kind(){return this.current;}
  set kind(k:{tag:string;data?:number}|{tag:"Goto";target:BasicBlock;loop_hint_attrs:ThinVec<unknown>}){
    if("target" in k){
      this.current.tag=k.tag;
      this.current.target=k.target;
      this.current.loop_hint_attrs=k.loop_hint_attrs;
      return;
    }
    if(k.tag!=="Return"&&k.tag!=="Unreachable"&&k.tag!=="UnwindTerminate")throw Error("invalid rewrite");
    this.current.tag=k.tag;this.current.data=k.data;
  }
  constructor(tag:string,action:UnwindAction={tag:"Continue"},func=new Procedure(abi("Rust")),bits=0,target=BasicBlock.new(1),imaginary_target=BasicBlock.ZERO,drop=false,readonly cases=new Uint32Array(),readonly size=cases.length){
    this.current={data:undefined as number|undefined,tag,place:new Place(drop),unwind:action,func,options:new Flags(bits),target,imaginary_target,real_target:target,loop_hint_attrs:ThinVec.new()};
  }
  clone(){
    const k=this.current;
    const e=new Exit(k.tag,k.unwind,k.func,k.options.bits,k.target,k.imaginary_target,k.place.drop,this.cases.slice());
    e.source_info=this.source_info;
    e.current.real_target=k.real_target;
    e.current.data=k.data;
    e.current.loop_hint_attrs=ThinVec.collect(k.loop_hint_attrs.iter());
    return e;
  }
  debug(){return this.current.tag;}
  unwind(){
    const k=this.current;
    const value=k.tag==="Drop"||k.tag==="InlineAsm"||k.tag==="Call"||k.tag==="Assert"||k.tag==="FalseUnwind"?k.unwind:null;
    return {value,is_some(){return value!==null;}};
  }
  unwind_mut(){return this;}
  unwrap(){if(!this.unwind().is_some())throw Error("missing cleanup");return this;}
  set value(v:UnwindAction){this.current.unwind=v;}
  successors(){
    const edges:BasicBlock[]=[];
    if(this.current.tag==="FalseEdge")edges.push(this.current.real_target,this.current.imaginary_target);
    if(this.current.tag==="SwitchInt")for(let i=0;i<this.size;i++)edges.push(BasicBlock.new(this.cases[i]));
    if(this.current.tag==="Goto")edges.push(this.current.target);
    const action=this.unwind().value;
    if(action!==null){
      edges.push(this.current.target);
      if(action.tag==="Cleanup")edges.push(action.data);
    }
    return new Iterator(edges);
  }
  successors_mut(f:(b:BasicBlock)=>BasicBlock){
    const k=this.current,action=this.unwind().value;
    const fork=k.tag==="FalseEdge",sw=k.tag==="SwitchInt";
    const cleanup=action?.tag==="Cleanup";
    const n=sw?this.size:fork||cleanup?2:k.tag==="Goto"||action!==null?1:0;
    for(let i=0;i<n;i++){
      const edge=sw?BasicBlock.new(this.cases[i]):fork?(i?k.imaginary_target:k.real_target):
        i&&action?.tag==="Cleanup"?action.data:k.target;
      const target=f(edge);
      if(sw)this.cases[i]=target;
      else if(fork){
        if(i)k.imaginary_target=target;
        else k.real_target=target;
      }else if(i&&action?.tag==="Cleanup")action.data=target;
      else k.target=target;
    }
  }
}

export class Block extends BasicBlockData<unknown>{
  strip_nops(){this.retain_statements(s=>s.kind.tag!=="Nop");}
  static fromExit(exit:Exit,cleanup:boolean){
    return new Block(ThinVec.new(),StmtDebugInfos.default(),exit as unknown as Block["terminator"],cleanup);
  }
}
export function indexed(table:BasicBlockData<unknown>[]){
  const cache=BasicBlocks.new(table),rows=new IndexedRows(table,BasicBlock);
  let shrinks=0;
  const blocks={
    len(){return rows.len();},
    at(i:BasicBlock){return rows.at(i);},
    iter_enumerated(){return rows.iter_enumerated();},
    as_mut(){return cache.as_mut();},
    as_mut_preserves_cfg(){return this;},
    invalidate_cfg_cache(){cache.invalidate_cfg_cache();},
    indices(){return table.map((_,i)=>BasicBlock.new(i));},
    iter_mut(){return table;},
    shrink_to_fit(){
      const values=table.slice();
      table.length=0;
      for(const item of values)table.push(item);
      shrinks++;
    }
  };
  return {cache,blocks,shrinks(){return shrinks;}};
}

export function model(blocks:ReturnType<typeof indexed>["blocks"],phase="Runtime"){
  return {source:{def_id(){return owner;}},local_decls:[],span:27n,basic_blocks:blocks,phase:{tag:phase},typing_env(){return {};}};
}

export function run(ctx:Context,term:Exit,fold=false){
  const exits=[term,new Exit("Return"),new Exit("UnwindResume")];
  const table=exits.map((exit,i)=>Block.fromExit(exit,i===2));
  const {cache,blocks}=indexed(table);
  const before=cache.cfg_cache();
  const pass=new AbortUnwindingCalls();
  try{
    const data=model(blocks);
    const tcx=ctx as unknown as TyCtxt<unknown>,body=data as unknown as Body<unknown>;
    pass.run_pass(tcx,body);
    if(fold)new MultipleReturnTerminators().run_pass(tcx,body);
  }finally{
    const after=cache.cfg_cache();
    const changed=!Arc.ptr_eq(before,after);
    before.release();after.release();
    if(ctx.fnLike&&ctx.proc.tag!=="Error"&&ctx.proc.tag!=="Other"&&!changed)throw Error("stale CFG");
  }
  return {len:blocks.len(),last:exits[2].kind.tag,action:term.current.unwind};
}
export function can(ctx:Context,a:ExternAbi){return fn_can_unwind(ctx,callee,a);}
if(import.meta.main){
  const ctx=new Context(new Procedure(abi("C")));
  for(const tag of ["Call","Drop","Assert","FalseUnwind","InlineAsm"]){
    const result=run(ctx,new Exit(tag));
    console.log(tag,result.action.tag,result.len,result.last);
  }
  for(const name of ["C-unwind","C"]){
    const edge=new Exit("Call",{tag:"Cleanup",data:BasicBlock.new(2)},new Procedure(abi(name)));
    const result=run(ctx,edge);
    console.log(name,result.action.tag,result.len,result.last);
  }
  const jump=new Exit("Goto");
  if(run(ctx,jump,true).len!==1||jump.kind.tag!=="Return")throw Error("branch fold");
  if(run(ctx,new Exit("InlineAsm",undefined,undefined,1<<8)).action.tag!=="Terminate")throw Error("MAY_UNWIND");
  ctx.wasm=true;ctx.panic=PanicStrategy.Abort;
  const wasm=run(ctx,new Exit("Call",undefined,new Procedure(abi("C-unwind"),"FnPtr")));
  if(wasm.last!=="Unreachable"||wasm.action.tag!=="Unreachable")throw Error("wasm no exception handling");
  ctx.panic=PanicStrategy.Unwind;
  let count=0;
  for(const abi of ExternAbi.ALL_VARIANTS)if(can(ctx,abi))count++;
  console.log(count);
}

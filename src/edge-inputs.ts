import {signature} from "./lint-handler";
import {definition} from "./expansion-bridge";
import {find,same,inputMethod} from "./query-contract";
import {verifyEvent} from "./linked-schema";
import {enumChoices} from "./walk-types";
import {sharedMir,blockConstructors,branchSlots} from "./patch-env";
import type {RecordIndex} from "./record-index";
import type {Directives} from "./use";
import {need} from "./traversal-model";

export function edgeInputs(ctx:RecordIndex,d:Directives,trace:string,blocks:string){
  const s=ctx.scope;
  const names=new Set(["rustc_index::Idx","rustc_index::IndexVec","rustc_middle::mir",
    "rustc_middle::ty::TyCtxt","tracing::debug","crate::PassPolicy"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&names.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"edge pass use "+path);
  }
  const root=s.parent?.();
  need(root&&!names.size&&!d.modules.length&&["Some","Vec","matches","unreachable"].every(name=>s.prelude(name)),
    "unresolved pass imports");
  verifyEvent(s,"debug",[trace,",",blocks,".","len","(",")"]);
  const pass=find(s,"crate::MirPass").owner;
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  const mir=definition(s,"Body","struct","rustc_middle::mir");
  same(mir,"TyCtxt",find(s,"TyCtxt"));
  definition(s,"Idx","trait","rustc_index::idx");
  const vec=definition(s,"IndexVec","struct","rustc_index::vec");
  same(mir,"IndexVec",find(s,"IndexVec"));
  signature(vec,"pub fn from_elem<S>(elem:T,universe:&IndexSlice<I,S>)->Self where T:Clone,{IndexVec::from_raw(vec![elem;universe.len()])}");
  signature(vec,"pub const fn from_raw(raw:Vec<T>)->Self{IndexVec{raw,_marker:PhantomData}}");
  signature(vec,"fn extend<J:IntoIterator<Item=T>>(&mut self,iter:J){self.raw.extend(iter);}");
  const slice=find(mir,"IndexSlice").owner;
  signature(slice,"pub fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(I,&T)>+ExactSizeIterator{let _=I::new(self.len());self.raw.iter().enumerate().map(|(n,t)|(I::new(n),t))}");
  for(const name of ["BasicBlock","BasicBlockData","SourceInfo","Terminator","TerminatorKind","InlineAsmOperand","InlineAsmMacro","UnwindAction","UnwindTerminateReason"])
    same(s,name,find(mir,name));
  const bb=find(s,"BasicBlock");
  need(bb.owner===mir&&bb.indexMax,"bounded block key");
  const cfg=find(s,"BasicBlocks").owner;
  signature(cfg,"pub fn as_mut(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>{self.invalidate_cfg_cache();&mut self.basic_blocks}");
  const term=find(s,"Terminator").owner;
  inputMethod(ctx,term,"impl<'tcx> Terminator<'tcx>","fn successors(&self)->Successors<'_>");
  signature(term,"pub fn goto(target:BasicBlock)->TerminatorKind<'tcx>{TerminatorKind::Goto{target,loop_hint_attrs:ThinVec::new()}}");
  const syntax=find(s,"TerminatorKind").owner;
  signature(syntax,"pub enum UnwindAction{Continue,Unreachable,Terminate(UnwindTerminateReason),Cleanup(BasicBlock),}");
  signature(syntax,"pub enum InlineAsmMacro{Asm,NakedAsm,}");
  const kinds=enumChoices(find(s,"TerminatorKind"));
  const call=kinds.get("Call")?.fields,asm=kinds.get("InlineAsm")?.fields;
  need(call?.get("target")?.type.join("")==="Option<BasicBlock>"&&call.get("unwind")?.type.join("")==="UnwindAction"&&
    asm?.get("asm_macro")?.type.join("")==="InlineAsmMacro"&&asm.get("unwind")?.type.join("")==="UnwindAction"&&
    asm.get("targets")?.type.join("")==="Box<[BasicBlock]>"&&asm.get("operands")?.type.join("")==="Box<[InlineAsmOperand<'tcx>]>","terminator operands");
  const operands=enumChoices(find(s,"InlineAsmOperand"));
  need(["Out","InOut","Label"].every(name=>operands.get(name)?.fields),"assembly operand variants");
  const data=sharedMir(ctx),ty=ctx.typeImport(s,["rustc_middle","ty","TyCtxt"],true);
  const reason=ctx.typeImport(s,["UnwindTerminateReason"]),macro=ctx.typeImport(s,["InlineAsmMacro"]);
  const {newBlock,newStatements}=blockConstructors(s);
  ctx.provide(s,"api",`import type * as m from "${data}";
import {Index,type Cases,type bool} from "@rc2ts/compat";
import {UnwindTerminateReason} from "${reason}";
export {InlineAsmMacro} from "${macro}";
import type {InlineAsmMacro} from "${macro}";
export type {TyCtxt} from "${ty}";
export type {bool};
export {type usize,None,unreachable} from "@rc2ts/compat";
export type SourceInfo=m.SourceInfo;
export type BasicBlock=m.BasicBlock;
export const BasicBlock=new Index<BasicBlock>(${bb.indexMax});
export const InlineAsmOperand={InOut:"InOut",Out:"Out",Label:"Label"} as const;
export const UnwindAction={Continue:"Continue",Unreachable:"Unreachable",Terminate:"Terminate",Cleanup:"Cleanup"} as const;
export type UnwindAction=Cases<{Continue:[],Unreachable:[],Terminate:[UnwindTerminateReason],Cleanup:[BasicBlock]}>;
type Input<T>=m.TerminatorKind<T>;
export type Call<T>=Omit<Extract<Input<T>,{tag:"Call"}>,"unwind">&{unwind:UnwindAction};
import {iter} from "@rc2ts/host";
export class Operands<T>{
    constructor(public values:m.InlineAsmOperand<T>[]){}
    iter(){return iter(this.values);}
}
export class Targets{
    readonly values:Uint32Array;
    constructor(items:BasicBlock[]){this.values=new Uint32Array(items);}
    iter(){return this;}
    // An immutable boxed slice of Copy indices. The loop consumes
    // all entries before it takes the mutable borrow of the graph.
    enumerate(){
        const pairs:[number,BasicBlock][]=[];
        for(let i=0;i<this.values.length;i++)pairs.push([i,BasicBlock.new(this.values[i])]);
        return pairs;
    }
    at(index:number){
        const values=this.values,i=index>>>0;
        if(i!==index||i>=values.length)throw RangeError("target");
        return BasicBlock.new(values[i]);
    }
    set(index:number,target:BasicBlock){
        const values=this.values,i=index>>>0;
        if(i!==index||i>=values.length)throw RangeError("target");
        values[i]=target;
    }
}
export type Asm<T>=Omit<Extract<Input<T>,{tag:"InlineAsm"}>,"unwind"|"targets"|"asm_macro"|"operands">&{
    unwind:UnwindAction;targets:Targets;operands:Operands<T>;asm_macro:InlineAsmMacro
};
export type TerminatorKind<T>=Exclude<Input<T>,{tag:"Call"|"InlineAsm"}>|Call<T>|Asm<T>;
export const TerminatorKind={
    Call:"Call" as const,InlineAsm:"InlineAsm" as const,
    goto(target:BasicBlock){return {tag:"Goto" as const,data:undefined,target,loop_hint_attrs:[],${branchSlots}};}
};
export interface Terminator<T>{
    kind:TerminatorKind<T>;
    source_info:SourceInfo;
}
type ThinVec<T>=T[];
type Statement<T>=m.Statement<T>;
const StmtDebugInfos={default(){return [];}};
export class BasicBlockData<T>{
    constructor(public statements:ThinVec<Statement<T>>,public after_last_stmt_debuginfos:m.StmtDebugInfos<T>,
        public terminator:Terminator<T>,public is_cleanup:boolean){}
${newBlock}
${newStatements}
}
type Block<T>=BasicBlockData<T>&{terminator:Terminator<T>&{successors():Iterable<BasicBlock>}};
export interface Body<T>{
    basic_blocks:{
        len():number;
        iter_enumerated():Iterable<{bb:BasicBlock,block:Block<T>}>;
        as_mut():{at(i:BasicBlock):BasicBlockData<T>;extend(blocks:BasicBlockData<T>[]):void};
    }
}
export const IndexVec={
    from_elem(elem:number,universe:{len():number}){return new Uint8Array(universe.len()).fill(elem);}
};
export const u8={saturating_add(x:number,y:number){return Math.min(255,x+y);}};
`);
  return ctx.relative(s,"api");
}

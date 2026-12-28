import {Pass,AllCallEdges,CriticalCallEdges} from "../output/rustc_mir_transform/src/add_call_guards";
import {InlineAsmMacro} from "../output/rustc_middle/src/mir/syntax.InlineAsmMacro.enum";
import {UnwindTerminateReason} from "../output/rustc_middle/src/mir/syntax.UnwindTerminateReason.enum";
import {Local,SourceInfo} from "../output/rustc_mir_transform/src/patch.inputs";
import {Targets,Operands,BasicBlock,BasicBlockData,type Call,type Asm,type TerminatorKind,type UnwindAction,type TyCtxt} from "../output/rustc_mir_transform/src/add_call_guards.api";
import {span} from "./mir-handles";

type T=unknown;
type Operand=Asm<T>["operands"]["values"][number];
type Out=Extract<Operand,{tag:"Out"}>;
class Slot{readonly local=Local.new(0);readonly projection=[];}
const place=new Slot();
class Payload<K extends string,V>{constructor(readonly tag:K,private value:V){} get data(){return this.value;}}
const cont:UnwindAction=new Payload("Continue",undefined);
const terminate:UnwindAction=new Payload("Terminate",UnwindTerminateReason.InCleanup);
const cleanup:UnwindAction=new Payload("Cleanup",BasicBlock.new(8));
const dead:UnwindAction=new Payload("Unreachable",undefined);
const marker={} as Call<T>["call_source"];
type Goto=Extract<TerminatorKind<T>,{tag:"Goto"}>;
class Edge<K extends "Call"|"InlineAsm"|"Return"|"Goto">{
    readonly func={tag:"Copy" as const,payload:place};
    readonly args=[];
    readonly destination=place;
    get call_source(){return marker;}
    readonly fn_span=span;
    readonly template=[];
    readonly line_spans=[];
    readonly options={} as Asm<T>["options"];
    constructor(readonly tag:K,public target:K extends "Goto"?BasicBlock:BasicBlock|null,
        readonly unwind:UnwindAction,readonly asm_macro:InlineAsmMacro,readonly targets:Targets,readonly operands:Operands<T>,public loop_hint_attrs:Goto["loop_hint_attrs"]=[]){}
}
const ret=new Edge("Return",null,cont,InlineAsmMacro.Asm,new Targets([]),new Operands<T>([]));
const out:Operand={tag:"Out",reg:{} as Out["reg"],late:false,place};
const label:Operand={tag:"Label",target_index:1};
const io:Operand={tag:"InOut",reg:out.reg,late:false,in_value:{tag:"Copy",payload:place},out_place:place};
function call(target:BasicBlock|null,unwind:UnwindAction):Call<T>{
    return new Edge("Call",target,unwind,InlineAsmMacro.Asm,new Targets([]),new Operands<T>([]));
}
function asm(operands:Operand[],unwind:UnwindAction,targets:BasicBlock[],asm_macro=InlineAsmMacro.Asm):Asm<T>{
    return new Edge("InlineAsm",null,unwind,asm_macro,new Targets(targets),new Operands(operands));
}
class Input{

    reads=0;
    constructor(public kind:TerminatorKind<T>,public source_info=SourceInfo.outermost(span)){}
    successors(){
        this.reads++;
        const values:BasicBlock[]=[],k=this.kind;
        if(k.tag==="Return")return values;
        if(k.tag==="Goto"){values.push(k.target);return values;}
        if(k.tag==="Call"){if(k.target!==null)values.push(k.target);}
        else if(k.tag==="InlineAsm"){for(const [_,b] of k.targets.iter().enumerate())values.push(b);}
        else throw Error("unexpected terminator");
        if(k.unwind.tag==="Cleanup")values.push(k.unwind.data);
        return values;
    }
}
class Block{
    statements:BasicBlockData<T>["statements"]=[];
    after_last_stmt_debuginfos:BasicBlockData<T>["after_last_stmt_debuginfos"]=[];
    private input:Input;
    get terminator(){return this.input;}
    constructor(kind:TerminatorKind<T>,public is_cleanup=false){this.input=new Input(kind);}
}
class Indexed{constructor(readonly bb:BasicBlock,readonly block:Block){}}
class Graph{
    changes=0;
    added=0;
    constructor(public nodes:Block[]){}
    len(){return this.nodes.length;}
    iter_enumerated(){
        const entries:{bb:BasicBlock,block:Block}[]=[];
        for(let i=0;i<this.nodes.length;i++)entries.push(new Indexed(BasicBlock.new(i),this.nodes[i]));
        return entries;
    }
    at(i:BasicBlock):BasicBlockData<T>{
        const n=i>>>0;
        if(n>=this.nodes.length)throw RangeError();return this.nodes[n];
    }
    extend(blocks:BasicBlockData<T>[]){
        for(const b of blocks){
            const kind=b.terminator.kind;
            if(kind.tag!=="Goto")throw Error("expected new goto");
            const edge=new Edge("Goto",kind.target,cont,InlineAsmMacro.Asm,new Targets([]),new Operands<T>([]),kind.loop_hint_attrs);
            const input=new Block(edge,b.is_cleanup);
            input.terminator.source_info=b.terminator.source_info;
            input.statements=b.statements;
            input.after_last_stmt_debuginfos=b.after_last_stmt_debuginfos;
            this.nodes.push(input);
            this.added++;
        }
    }
    as_mut(){
        this.changes++;
        return this;
    }
}
export function run(all:boolean,n:number){
    const x=BasicBlock.new(7),y=BasicBlock.new(8);
    const blocks=[
        new Block(call(x,cont)),new Block(call(x,cleanup),true),new Block(call(null,cleanup)),
        new Block(asm([out,label],cont,[x,y])),new Block(asm([io],terminate,[x])),
        new Block(asm([label],cont,[x,y])),new Block(asm([io],dead,[x])),new Block(ret),new Block(ret),
        new Block(asm([out,label],cont,[x,y],InlineAsmMacro.NakedAsm)),new Block(call(x,terminate)),
        new Block(call(x,dead)),new Block(call(BasicBlock.new(13),terminate)),new Block(ret)
    ];
    for(let i=0;i<n;i++)blocks.push(new Block(call(x,cont)));
    const basic_blocks=new Graph(blocks),pass=new Pass<T>(all?AllCallEdges:CriticalCallEdges);
    pass.run_pass({} as TyCtxt<T>,{basic_blocks});
    return basic_blocks;
}
export function empty(){
    const basic_blocks=new Graph([new Block(call(BasicBlock.new(1),terminate)),new Block(ret)]);
    new Pass<T>(AllCallEdges).run_pass({} as TyCtxt<T>,{basic_blocks});
    return basic_blocks;
}
if(import.meta.main){
    for(const all of [false,true]){
        const graph=run(all,0);
        console.log(JSON.stringify(graph));
    }
    console.log(run(false,247).added,run(true,247).added,empty().changes);
}

import {SwitchTargets as PackedTargets} from "../output/rustc_middle/src/mir/terminator.table";
import {BasicBlock,type BasicBlockData} from "../output/rustc_mir_transform/src/patch.inputs";
export class Blocks<B extends BasicBlockData<unknown>> {
  changes=0;
  preserves=0;
  constructor(readonly values:B[],readonly order?:BasicBlock[]){}
  reverse_postorder(){if(!this.order)throw Error('expected cached order');return new SliceView(this.order);}
  at(bb:BasicBlock){
    const a=this.values,i=Number(bb)>>>0;
    if(i>=a.length)throw RangeError("block");
    return a[i];
  }
  len(){return this.values.length;}
  iter_enumerated(){
    const pairs:{bb:BasicBlock,block:B}[]=[];
    for(let i=0;i<this.values.length;i++)pairs.push({bb:BasicBlock.new(i),block:this.values[i]});
    return pairs;
  }
  as_mut(){this.changes++;return this.values;}
  as_mut_preserves_cfg(){this.preserves++;return this.values;}
}

import {Statement,type StatementKind,type SourceInfo,type Terminator} from "../output/rustc_mir_transform/src/patch.inputs";
export class Instruction<K extends StatementKind<unknown>> extends Statement<unknown>{
    constructor(source:SourceInfo,public override kind:K){super(source,kind,[]);}
}
export class Data<S extends Statement<unknown>,Term extends Terminator<unknown>>{
    readonly after_last_stmt_debuginfos=[];
    mono_successors(this:{terminator:{successors():import("../output/rustc_middle/src/mir/traversal.imports").Successors}}){
        return this.terminator.successors();
    }
    is_cleanup=false;
    is_empty_unreachable(){return this.statements.length===0&&this.terminator.kind.tag==="Unreachable";}
    constructor(public statements:S[],public terminator:Term){}
}
import {TerminatorKind,type Body} from "../output/rustc_mir_transform/src/patch.inputs";
import {span} from "./mir-handles";
import type {TyCtxt,Body as Evaluated} from "../output/rustc_mir_transform/src/simplify_branches.api";
// A MIR source is an opaque handle passed to the query provider.
type Origin=Evaluated<unknown>["source"];
interface Source extends Origin{}
class Source{}
export class Cfg<B extends BasicBlockData<unknown>,D extends Body<unknown>["local_decls"]=Body<unknown>["local_decls"],E=ReturnType<Evaluated<unknown>["typing_env"]>,Info=never> implements Body<unknown>{
    get span(){return span;}
    copies=0;
    at(b:BasicBlock){return this.basic_blocks.at(b);}
    basic_blocks_mut(){return this.basic_blocks.as_mut();}
    terminator_loc(block:BasicBlock){return {block,statement_index:this.at(block).statements.length};}
    readonly source=new Source();
    typing_env(cx:TyCtxt<unknown>){
        if(this.context!==cx)throw Error("context");
        if(!this.env)throw Error("typing env");return this.env;
    }
    get basic_blocks(){return this.graph;}
    set basic_blocks(b:Blocks<B>){this.graph=b;}
    constructor(private graph:Blocks<B>,readonly local_decls:D,readonly context?:TyCtxt<unknown>,readonly env?:E,readonly var_debug_info:Info[]=[]){}
    clone_kind(kind:TerminatorKind<unknown>){
        this.copies++;
        if(kind.tag==="Return")return TerminatorKind.Return;
        if(kind.tag==="Goto")return TerminatorKind.Goto(kind.target,kind.loop_hint_attrs.slice());
        throw Error("unexpected clone");
    }
}

import type {Ty} from "../output/rustc_const_eval/src/util/@alignment";
export class TypingEnv {
    as_query_input(value:Ty<unknown>){return {typing_env:this,value};}
}

export class Op<K extends string,P>{
    constructor(readonly tag:K,readonly payload:P,private dtype?:import("../output/rustc_mir_transform/src/unreachable_prop.api").Ty<unknown>){}
    ty(){
        if(!this.dtype)throw Error("missing operand type");
        return this.dtype;
    }
    to_copy(){return this.tag==="Move"?{tag:"Copy" as const,payload:this.payload}:this.clone();}
    clone(){return new Op(this.tag,this.payload,this.dtype);}
}

import {SliceView} from "../src/collection-bi";
// Keep the same data representation as the terminators allocated by MirPatch.
// The traversal probe visits switch, goto, unreachable and return terminators.
export function term<K extends TerminatorKind<unknown>>(source_info:SourceInfo,kind:K){
    return {source_info,kind,
        successors(){
            const edges:number[]=[];
            const kind=this.kind;
            if(kind.tag==="SwitchInt"){
                const targets=(kind.targets as PackedTargets).all_targets();
                for(let i=0;i<targets.len();i++)edges.push(targets.at(i));
            }else if(kind.tag==="Goto")edges.push(kind.target);
            else if(kind.tag!=="Unreachable"&&kind.tag!=="Return")throw Error("unexpected traversal");
            return new SliceView(edges).iter().map(v=>v);
        }
    };
}

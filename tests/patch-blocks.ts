import {BasicBlock,type BasicBlockData} from "../output/rustc_mir_transform/src/patch.inputs";
export class Blocks<B extends BasicBlockData<unknown>> {
  changes=0;
  preserves=0;
  constructor(readonly values:B[]){}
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
    is_cleanup=false;
    constructor(public statements:S[],public terminator:Term){}
}
import {TerminatorKind,type Body} from "../output/rustc_mir_transform/src/patch.inputs";
import {span} from "./mir-handles";
import type {TyCtxt,Body as Evaluated} from "../output/rustc_mir_transform/src/simplify_branches.api";
export class Cfg<B extends BasicBlockData<unknown>,D extends Body<unknown>["local_decls"]=Body<unknown>["local_decls"],E=ReturnType<Evaluated<unknown>["typing_env"]>> implements Body<unknown>{
    readonly span=span;
    copies=0;
    readonly source={} as Evaluated<unknown>["source"];
    typing_env(cx:TyCtxt<unknown>){
        if(this.context!==cx)throw Error("context");
        if(!this.env)throw Error("typing env");return this.env;
    }
    constructor(public basic_blocks:Blocks<B>,readonly local_decls:D,readonly context?:TyCtxt<unknown>,readonly env?:E){}
    clone_kind(kind:TerminatorKind<unknown>){
        this.copies++;
        if(kind.tag==="Goto")return TerminatorKind.Goto(kind.target,kind.loop_hint_attrs.slice());
        throw Error("unexpected clone");
    }
}

import type {Ty} from "../output/rustc_const_eval/src/util/@alignment";
export class TypingEnv {
    as_query_input(value:Ty<unknown>){return {typing_env:this,value};}
}

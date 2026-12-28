import {Blocks} from "./patch-blocks";
import {SimplifyConstCondition,Pass} from "../output/rustc_mir_transform/src/simplify_branches";
import type {Operand,Block,Body,Branch,TyCtxt,Place,StatementKind} from "../output/rustc_mir_transform/src/simplify_branches.api";
import {Statement,Local,BasicBlock,SourceInfo,TerminatorKind} from "../output/rustc_mir_transform/src/patch.inputs";
import type * as mir from "../output/rustc_middle/src/mir/mod.mut";
import {WithRetag} from "../output/rustc_middle/src/mir/syntax.WithRetag.enum";
import {span,ty} from "./mir-handles";

// Only opaque identity keys use the same handles as the MIR queue tests.
type T=unknown;
type Val=Extract<mir.Const<T>,{tag:"Val"}>["data"];
type Assert=Extract<Branch<T>,{tag:"Assert"}>;
type Switch=Extract<mir.TerminatorKind<T>,{tag:"SwitchInt"}>;
type Env=ReturnType<Body<T>["typing_env"]>;
const tcx={} as TyCtxt<T>,env={} as Env;
const source=SourceInfo.outermost(span);
class Op<K extends string,P>{
    constructor(readonly tag:K,readonly payload:P){}
}
class Assume{readonly tag="Assume";constructor(readonly payload:Operand<T>){} }
class Literal {
    readonly tag="Val";
    readonly data:Val=[{} as Val[0],ty];
    constructor(private n:bigint|null){}
    try_eval_bool(cx:TyCtxt<T>,typing_env:Env){
        if(cx!==tcx||typing_env!==env)throw Error("wrong constant evaluation context");
        if(this.n===null)return null;const n=Number(this.n);return n===0?false:n===1?true:null;
    }
    try_eval_bits(cx:TyCtxt<T>,typing_env:Env){
        if(cx!==tcx||typing_env!==env)throw Error("wrong constant evaluation context");
        return this.n;
    }
}
class Holder{readonly span=span;readonly user_ty=null;constructor(private value:Literal){}get const_(){return this.value;}}
function number(n:bigint|null):Operand<T>{
    return new Op("Constant",new Holder(new Literal(n)));
}
function assertion(cond:Operand<T>,expected:boolean){
    return {tag:"Assert" as const,data:undefined,target:BasicBlock.new(0),loop_hint_attrs:undefined,discr:undefined,targets:undefined,cond,expected,msg:{} as Assert["msg"],unwind:{} as Assert["unwind"]};
}
class Targets{
    target_for_value(n:bigint){return BasicBlock.new(n===127n?1:2);}
}
function select(discr:Operand<T>){
    const targets=new Targets() as Targets&Switch["targets"];
    return {tag:"SwitchInt" as const,data:undefined,target:undefined,loop_hint_attrs:undefined,discr,targets,cond:undefined,expected:undefined,msg:undefined,unwind:undefined};
}
class Instruction extends Statement<T>{
    constructor(public override kind:StatementKind<T>){super(source,kind,[]);}
}
function assume(payload:Operand<T>){
    const k={kind:"Intrinsic" as const,Intrinsic:new Assume(payload),Assign:undefined,StorageLive:undefined};return new Instruction(k);
}
function assign(p:Place<T>,n:bigint){
    const use:{kind:"Use";Use:[Operand<T>,WithRetag];CopyForDeref:undefined}={kind:"Use",Use:[number(n),WithRetag.No],CopyForDeref:undefined};
    const k:Extract<StatementKind<T>,{kind:"Assign"}>&{Intrinsic:undefined,StorageLive:undefined}={kind:"Assign",Intrinsic:undefined,Assign:[p,use],StorageLive:undefined};
    return new Instruction(k);
}
class Data {
    readonly after_last_stmt_debuginfos=[];
    readonly is_cleanup=false;
    constructor(public statements:Instruction[],public terminator:Block<T>["terminator"]){}
}
function block(kind:Branch<T>,...statements:Instruction[]):Block<T>{
    return new Data(statements,{source_info:source,kind});
}
export function run(){
    const p={local:Local.new(1),projection:[]};
    const copy:Operand<T>=new Op("Copy",{local:p.local,projection:p.projection});
    const move:Operand<T>=new Op("Move",p);
    const wrong:Operand<T>=new Op("Copy",{local:Local.new(0),projection:p.projection});
    const blocks=new Blocks([
        block(TerminatorKind.Return,assume(number(1n))),
        block(assertion(number(1n),true),assign(p,0n),assume(copy)),
        block(select(copy),assign(p,127n)),
        block(assertion(move,false),assign(p,0n)),
        block(select(copy),assign(p,1n),assume(number(null))),
        block(assertion(number(0n),true)),
        block(assertion(wrong,true),assign(p,1n)),
        block(select(number(null))),
        block(select(number(2n**117n))),
        block(assertion(number(2n),true)),
    ]);
    const body:Body<T>={
        span,source:{} as Body<T>["source"],local_decls:[],basic_blocks:blocks,
        typing_env(cx){if(cx!==tcx)throw Error("context");return env;},
        clone_kind(kind){return {...kind};}
    };
    const pass=new Pass<T>(SimplifyConstCondition.Final);
    pass.run_pass(tcx,body);
    if(blocks.changes!==1)throw Error("missing CFG invalidation");
    return blocks;
}
if(import.meta.main){
    const blocks=run();
    for(const b of blocks.values){
        const term=b.terminator.kind;
        console.log(b.statements.length,b.statements[0]?.kind.kind??"-",term.tag,term.tag==="Goto"?Number(term.target):-1);
    }
}

import {SwitchTargets} from "../output/rustc_middle/src/mir/terminator.table";
import {term,Cfg,Blocks,Instruction,Data,Op} from "./patch-blocks";
import {UnreachableEnumBranching} from "../output/rustc_mir_transform/src/unreachable_enum_branching";
import type {Ty,TyCtxt,Body,TyAndLayout,BasicBlockData,StatementKind,TerminatorKind as Kind} from "../output/rustc_mir_transform/src/unreachable_enum_branching.api";
import {Assignment,Local,BasicBlock,SourceInfo,TerminatorKind} from "../output/rustc_mir_transform/src/patch.inputs";
import type {VariantIdx} from "types/rustc_abi";
import {span} from "./mir-handles";
type T=unknown;
type Env=ReturnType<Body<T>["typing_env"]>;
const source=SourceInfo.outermost(span);
const bb=(n:number)=>BasicBlock.new(n);
const idx=(n:number)=>n as VariantIdx;
const high=2n**113n+42n;
class Enumeration{
    constructor(readonly vals:bigint[]|null,readonly layout:TyAndLayout<T>|null,readonly isEnum=true){}
    is_enum(){return this.isEnum;}
    discriminant_for_variant(cx:TyCtxt<T>,i:VariantIdx){
        if(cx!==tcx)throw Error("context");
        if(!this.vals)return null;
        return {val:this.vals[i>>>0]};
    }
    variant_range(cx:TyCtxt<T>){
        if(cx!==tcx)throw Error("context");
        const a:VariantIdx[]=[];
        if(!this.vals)return null;
        for(let i=0;i<this.vals.length;i++)a.push(idx(i));
        return a;
    }
}
function ty(vals:bigint[]|null,layout:TyAndLayout<T>["variants"]|null,isEnum=true){
    return new Enumeration(vals,layout?{variants:layout}:null,isEnum) as Enumeration&Ty<T>;
}
class Layout{
    constructor(readonly vacant:boolean){}
    is_uninhabited(){return this.vacant;}
}
class Fields{
    iter_enumerated(){
        return [{idx:idx(0),layout:new Layout(false)},{idx:idx(1),layout:new Layout(true)},{idx:idx(2),layout:new Layout(false)}];
    }
}
class Typing{
    as_query_input(value:Ty<T>){return {typing_env:env,value};}
}
const env=new Typing() as Typing&Env;
class Context{
    layout_of(input:{typing_env:Env,value:Enumeration}){
        if(input.typing_env!==env)throw Error("typing_env");
        return input.value.layout;
    }
}
const tcx=new Context() as Context&TyCtxt<T>;
class Address{
    readonly projection=[];
    constructor(readonly local:Local,readonly value:Ty<T>){}
    as_local(){return this.local;}
    ty(body:Body<T>,cx:TyCtxt<T>){if(cx!==tcx)throw Error("context");return {ty:this.value};}
}
function block(kind:Kind<T>,...statements:Instruction<StatementKind<T>>[]):BasicBlockData<T>{
    return new Data(statements,term(source,kind));
}
function branch(t:Ty<T>,move=true,correct=true){
    const dest=new Address(Local.new(1),t);
    const p=new Address(Local.new(2),t);
    const assign=new Assignment(dest,{kind:"Discriminant" as const,Discriminant:p,Use:undefined,CopyForDeref:undefined});
    const k={kind:"Assign" as const,Intrinsic:undefined,Assign:assign,StorageLive:undefined,StorageDead:undefined};
    const discr=new Op<"Move"|"Copy",Address>(move?"Move":"Copy",correct?dest:p);
    const table=SwitchTargets.static_if(0n,bb(0),bb(2));table.add_target(1n,bb(1));
    const kind={tag:"SwitchInt" as const,data:undefined,target:undefined,loop_hint_attrs:undefined,discr,targets:table,cond:undefined,expected:undefined,msg:undefined,unwind:undefined,place:undefined,replace:undefined,drop:undefined,operands:undefined,func:undefined} as const;return block(kind,new Instruction(source,k));
}
export function run(){
    const empty=ty([],{tag:"Empty"});
    const multi=ty([0n,1n,high],{tag:"Multiple",variants:new Fields()});
    const single=ty(null,{tag:"Single",index:idx(1)});
    const cleanup=branch(empty);cleanup.is_cleanup=true;
    const blocks=new Blocks([
        block(TerminatorKind.Return),block(TerminatorKind.Return),block(TerminatorKind.Return),
        branch(multi),branch(empty),branch(single),branch(ty([0n,1n,4n,5n],null)),
        branch(ty(null,null)),branch(multi,false),branch(multi,true,false),branch(ty([],{tag:"Empty"},false)),cleanup,
    ]);
    const body=new Cfg(blocks,[],tcx,env);
    new UnreachableEnumBranching<T>().run_pass(tcx,body);
    const report:string[]=[];
    for(const b of blocks.values){
        const k=b.terminator.kind;
        if(k.tag==="SwitchInt"){
            const {targets}=k;
            if(report.length===3&&BigInt(targets.all_values().at(2))!==high)throw Error("lost u128 discriminant");
            report.push(targets.all_targets_mut().join(","));
        }else report.push(k.tag);
    }
    return {blocks,report:report.join("|")};
}
if(import.meta.main)console.log(run().report);

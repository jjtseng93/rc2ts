import {LintAndRemoveUninhabited} from "../output/rustc_mir_transform/src/lint_and_remove_uninhabited";
import {DefKind,UNREACHABLE_CODE,RETURN_PLACE,type BasicBlock,type SourceInfo,type TyCtxt,type Ty,type Block,type Term,type Body,type UnreachableDueToUninhabited} from "../output/rustc_mir_transform/src/lint_and_remove_uninhabited.api";
import type {LocalDefId,DefId} from "types/rustc_span/def_id";
import type {Local,SourceScope,ConstValue} from "types/rustc_middle/mir";
import type {CallSource,WithRetag,UnwindAction,FakeReadCause} from "types/rustc_middle/mir/syntax";
import type {HirId} from "types/rustc_hir";
import type {LocalModId} from "types/rustc_span/def_id";
import type {TypingEnv} from "types/rustc_middle/ty";
import type {SourceMap} from "types/rustc_span/source_map";
type T=1;
const id={} as LocalDefId,def_id={expect_local(){return id;}} as DefId&{expect_local():LocalDefId};
const root={} as HirId,module={} as LocalModId,env={} as TypingEnv<T>,map={} as SourceMap;
function check(n:boolean){if(!n)throw Error("uninhabited path");}
class Site{
    constructor(readonly index:number,readonly external:boolean){}
    in_external_macro(sm:object){check(sm===map);return this.external;}
}
class Info { readonly scope=0 as SourceScope;constructor(readonly span:SourceInfo["span"]){} }
function loc(index:number,external=false):SourceInfo{
    return new Info(new Site(index,external) as Site&SourceInfo["span"]);
}
class Kind{
    constructor(readonly name:string,readonly inhabited:boolean){}
    is_inhabited_from(cx:TyCtxt<T>,m:object,e:object){check(m===module&&e===env);return this.inhabited;}
    is_never(){return this.name==="!";}
    is_unit(){return this.name==="()";}
}
function ty(name:string,inhabited=false){return new Kind(name,inhabited) as Kind&Ty<T>;}
const empty=ty("空🦀"),never=ty("!"),unit=ty("()",true);
const unwrap={lint_root:root};
const scope={local_data:{as_ref(){return {unwrap_crate_local(){return unwrap;}};}}};
const source_scopes={at(i:SourceScope){if(i!==0)throw RangeError();return scope;}};
function place(t:Ty<T>,local=1 as Local){
    return {local,projection:[],ty(){return {ty:t};},as_local(){return local;}};
}
const unwind={} as UnwindAction;
const call_source={} as CallSource;
class Edge<K extends "Call"|"Drop"|"Goto"|"Return"|"Unreachable",B,D>{
    readonly loop_hint_attrs=[];
    readonly args=[];
    readonly fn_span=loc(99).span;
    readonly unwind=unwind;
    get call_source(){return call_source;}
    readonly func={tag:"Copy" as const,payload:place(unit)};
    readonly place=place(unit);
    readonly replace=false;
    readonly drop=null;
    constructor(readonly tag:K,public target:B,readonly destination:D){}
}
function call(destination:Ty<T>,target:BasicBlock|null):Term<T>{
    return new Edge("Call",target,place(destination));
}
type Stmt=Block<T>["statements"][number];
class Statement {
    constructor(readonly source_info:SourceInfo,readonly kind:Stmt["kind"]){}
}
class Terminator {
    constructor(readonly source_info:SourceInfo,readonly kind:Term<T>){}
}
class Constant {
    readonly tag="Constant";
    constructor(readonly payload:ConstOp){}
}
class ConstOp {
    readonly user_ty=null;
    readonly const_;
    constructor(readonly t:Ty<T>,readonly span:SourceInfo["span"]){this.const_={tag:"Val" as const,data:[{} as ConstValue,t] as [ConstValue,Ty<T>]};}
    ty(){return this.t;}
}
function assign(index:number,t:Ty<T>,lhs:Local):Stmt{
    const source_info=loc(index),constant=new ConstOp(t,source_info.span);
    return new Statement(source_info,{kind:"Assign",Assign:{lhs:place(t,lhs),rvalue:{kind:"Use",Use:[new Constant(constant),{} as WithRetag]}}});
}
class Data {
    constructor(readonly statements:readonly Stmt[], readonly terminator:Block<T>["terminator"]){}
}

function block(i:number,kind:Term<T>,statements:Stmt[]=[],external=false):Block<T>{
    return new Data(statements,new Terminator(loc(i,external),kind));
}
const bb=(i:number)=>i as BasicBlock;
class Blocks {
    private invalidated=false;
    predReads=0;
    constructor(readonly rows:Data[]){}
    as_mut(){this.invalidated=true;return this.rows;}
    at(b:BasicBlock){const row=this.rows.at(b);if(!(row instanceof Data))throw RangeError("block");return row;}
    predecessors(){
        const term=this.at(bb(4)).terminator.kind;
        check(this.invalidated&&term.tag==="Call"&&term.target===null);
        this.predReads++;
        return new Preds(this);
    }
}
class Preds {
    constructor(private blocks:Blocks){}
    at(target:BasicBlock){
        const preds:BasicBlock[]=[];
        for(let i=0;i<this.blocks.rows.length;i++){
            const kind=this.blocks.at(bb(i)).terminator.kind;
            if((kind.tag==="Call"||kind.tag==="Goto"||kind.tag==="Drop")&&kind.target===target)preds.push(bb(i));
        }
        return preds;
    }
}
export function run(k:DefKind,ret:Ty<T>=unit,shared=false){
    const data=[
        block(0,call(empty,bb(7))),
        block(1,call(empty,bb(10))),
        block(2,call(never,bb(10))),
        block(3,call(unit,bb(10))),
        block(4,call(empty,bb(8)),[],true),
        block(5,call(empty,null)),
        block(6,call(empty,bb(11))),
        block(7,new Edge("Goto",bb(8),undefined),[
            assign(70,unit,1 as Local),assign(71,ty("i32",true),RETURN_PLACE),
            new Statement(loc(72),{kind:"StorageLive",StorageLive:1 as Local}),
        ]),
        block(8,new Edge("Drop",bb(9),undefined)),
        block(9,new Edge("Return",undefined,undefined),[new Statement(loc(90),{kind:"FakeRead",FakeRead:[{} as FakeReadCause,place(unit)]})]),
        block(10,new Edge("Return",undefined,undefined),[new Statement(loc(100),{kind:"Nop"})]),
        block(11,new Edge("Return",undefined,undefined)),
    ];
    if(shared)data.push(block(12,new Edge("Goto",bb(8),undefined)));
    const blocks=new Blocks(data);
    const body:Body<T>={source:{def_id(){return def_id;}},typing_env(){return env;},local_decls:[{ty:ret}],source_scopes,basic_blocks:blocks};
    const messages:string[]=[];
    const cx={
        sess:{source_map(){return map;}},
        parent_module_from_def_id(d:LocalDefId){check(d===id);return module;},
        def_kind(d:LocalDefId){check(d===id);return {tag:k};},
        emit_node_span_lint(key:typeof UNREACHABLE_CODE,r:unknown,span:unknown,report:UnreachableDueToUninhabited<T>){
            const {expr,orig,descr,ty}=report.fields;
            check(key===UNREACHABLE_CODE&&r===root&&span===expr&&ty===empty);
            check(report.label.replace("{$descr}",descr)===report.message.replace("{$descr}",descr));
            check(report.orig==="any code following this expression is unreachable");
            check(report.note.replace("{$ty}",empty.name)==="this expression has type `空🦀`, which is uninhabited");
            messages.push(report.message.replace("{$descr}",descr)+" "+(expr as Site&SourceInfo["span"]).index+" "+(orig as Site&SourceInfo["span"]).index);
        },
    };
    new LintAndRemoveUninhabited<T>().run_pass(cx as typeof cx&TyCtxt<T>,body);
    for(let i=0;i<=6;i++){
        const term=blocks.at(bb(i)).terminator.kind;
        check(term.tag==="Call"&&term.target===(i===3?10:null));
    }
    return messages.join(",")+"#"+blocks.predReads;
}
if(import.meta.main)console.log(run(DefKind.Fn),run(DefKind.Const),run(DefKind.AssocFn,never),run(DefKind.AssocFn,unit,true));

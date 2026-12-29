import {deduced_param_attrs} from "../output/rustc_mir_transform/src/deduce_param_attrs";
import {ty,OptLevel,type Ty,type TyCtxt,type Body,type Place,type Terminator} from "../output/rustc_mir_transform/src/deduce_param_attrs.api";
import {UsageSummary} from "../output/rustc_middle/src/middle/deduced_param_attrs";
import {OwnedVec} from "../src/collections";
import {span,region,ty as raw} from "./mir-handles";
import {LanguageItems,LangItem} from "../output/rustc_attr_ir/src/lang_items";
import type {LocalDefId} from "types/rustc_span/def_id";
import type {SourceScope,Local,BasicBlock} from "types/rustc_middle/mir";
import type {UnwindAction,CallSource} from "types/rustc_middle/mir/syntax";

type T=unknown;
type Entry=Body<T>["basic_blocks"][number];
type Stmt=Entry["statements"][number];
export const id={} as LocalDefId,source_info={scope:0 as SourceScope,span};
const bb=(n:number)=>n as BasicBlock;
class Address implements Place<T>{
    readonly local;
    readonly first;
    readonly projection:Place<T>["projection"];
    constructor(n:number,indirect=false){
        this.local=n as Local;
        this.first=indirect?{kind:"Deref" as const}:null;this.projection=this.first?[this.first]:[];
    }
    is_indirect_first_projection(){return this.first?.kind==="Deref";}
}
class Arg<K extends "Move"|"Copy">{
    constructor(readonly tag:K,readonly payload:Address){}
}
class Exit{readonly source_info=source_info;constructor(readonly kind:Terminator<T>["kind"]){} }
function term(kind:Terminator<T>["kind"]):Terminator<T>{return new Exit(kind);}
const callSource={} as CallSource;
const unwind={} as UnwindAction;
const func=new Arg("Copy",new Address(7));
class Argument {constructor(readonly node:Arg<"Move">){}}
const args=[new Argument(new Arg("Move",new Address(4))),new Argument(new Arg("Move",new Address(5,true)))];
class Edge<K extends string,A,P,D>{
    readonly func=func;
    readonly fn_span=span;
    readonly target=bb(1);
    readonly unwind=unwind;
    get call_source(){return callSource;}
    readonly replace=false;
    readonly drop=null;
    constructor(readonly tag:K,readonly args:A,readonly place:P,readonly destination:D){}
}
function call(){
    return term(new Edge("Call",args,undefined,new Address(6)));
}
function drop(){
    return term(new Edge("Drop",[],new Address(3),undefined));
}
class Row implements Entry{
    after_last_stmt_debuginfos=[];
    constructor(readonly terminator:Terminator<T>,readonly statements:Stmt[]=[]){}
}
class Pair<K>{constructor(readonly lhs:Address,readonly rvalue:K){}}
class Write<K>{
    readonly kind="Assign";
    constructor(readonly Assign:Pair<K>){}
}
class Statement<K>{
    source_info=source_info;
    debuginfos=[];
    constructor(readonly kind:Write<K>){}
}
function borrow(n:number,shared:boolean):Stmt{
    const place=new Address(n);
    const lhs=new Address(8);
    if(shared)return new Statement(new Write(new Pair(lhs,{kind:"Ref",Ref:[region,{tag:"Shared"},place]})));
    return new Statement(new Write(new Pair(lhs,{kind:"RawPtr",RawPtr:[{tag:"Const"},place]})));
}
export class Frame implements Body<T>{
    span=span;
    coroutine=null;
    required_consts=null;
    user_type_annotations=[{span,inferred_ty:raw}];
    var_debug_info=OwnedVec.new<never>();
    source_scopes=[{span,parent_scope:null,inlined:null,inlined_parent_scope:null}];
    local_decls=Array.from({length:9},()=>({ty:raw,user_ty:null,source_info}));
    basic_blocks:Row[];
    spread_arg:Local|null=null;
    arg_count=7;
    constructor(tail:boolean){
        this.basic_blocks=[new Row(call(),[borrow(1,true),borrow(2,false)]),new Row(drop()),
            new Row(tail?term(new Edge("TailCall",args,undefined,undefined)):term(new Edge("Return",[],undefined,undefined)))];
    }
}
type Kind=ReturnType<Ty<T>["kind"]>;
class DataType{
    constructor(readonly tagInfo:Kind,readonly signature:Ty<T>[]=[]){}
    kind(){return this.tagInfo;}
    fn_sig(){
        const signature=this.signature;
        return {inputs_and_output(){return {skip_binder(){return signature;}};}};
    }
    instantiate_identity(){return this;}
    skip_norm_wip(){return this;}
}
export function type(kind:Kind,signature:Ty<T>[]=[]){
    return new DataType(kind,signature) as DataType&Ty<T>;
}
class Arena{
    alloc_from_iter<A>(items:readonly A[]){const dst:A[]=[];for(let i=0;i<items.length;i++)dst.push(items[i]);return dst;}
}
const items=LanguageItems.new();
items.set(LangItem.Freeze,{krate:1,index:7});
export class Cx implements TyCtxt<T>{
    sess={opts:{optimize:OptLevel.More,incremental:null as string|null}};
    arena=new Arena();
    items=items;
    available=true;
    always=false;
    requests=0;
    body=new Frame(false);
    value=type({tag:ty.FnDef},[type({tag:ty.Int}),type({tag:ty.Adt})]);
    lang_items(){return this.items;}
    type_of(key:LocalDefId){if(key!==id)throw Error("definition");return this.value;}
    is_mir_available(){return this.available;}
    constness(){return {tag:"Const" as const,always:this.always};}
    optimized_mir(){this.requests++;return this.body;}
}
export function run(cx=new Cx()){
    const attrs=deduced_param_attrs(cx,id),out:number[]=[];
    for(const p of attrs){
        let flags=0;
        for(const flag of [UsageSummary.DROP,UsageSummary.SHARED_BORROW,UsageSummary.MUTATE,UsageSummary.CAPTURE])
            if(p.usage.contains(flag))flags|=flag;
        out.push(flags);
    }
    return out.join(",");
}
export function report(){
    const cx=new Cx(),ordinary=run(cx);
    cx.body=new Frame(true);
    return ordinary+"|"+run(cx);
}
if(import.meta.main)console.log(report());

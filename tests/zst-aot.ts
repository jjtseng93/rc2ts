import {RemoveZsts} from "../output/rustc_mir_transform/src/remove_zsts";
import {ty,type TypingEnv,Const,ConstValue,type Ty,type Place,type TyCtxt,type Block,type Body,type VarDebugInfo,type Operand,type Statement,type LocalDecls} from "../output/rustc_mir_transform/src/remove_zsts.api";
import {Assignment,Statement as Stmt,Local,SourceInfo,BasicBlock,TerminatorKind} from "../output/rustc_mir_transform/src/patch.inputs";

import {WithRetag} from "../output/rustc_middle/src/mir/syntax.WithRetag.enum";
import type {DefId} from "types/rustc_span/def_id";
import type {Symbol} from "types/rustc_span";
import {span} from "./mir-handles";
type T=unknown;
type Kind=ReturnType<Ty<T>["kind"]>;
export const info=SourceInfo.outermost(span),id={} as DefId;
class DataType{
    constructor(private shape:Kind){}
    kind(){return this.shape;}
    is_coroutine(){return this.shape.tag===ty.Coroutine;}
    instantiate_identity(){return this;}
    skip_norm_wip(){return this;}
}
class Slots<K extends ty,U,A,C>{
    constructor(readonly tag:K,readonly Tuple:U,readonly Array:A,readonly Coroutine:C){}
}
function shape(k:Kind):Kind{
    if("Tuple" in k&&k.tag===ty.Tuple)return new Slots(k.tag,k.Tuple,undefined,undefined);
    if("Array" in k&&k.tag===ty.Array)return new Slots(k.tag,undefined,k.Array,undefined);
    if("Coroutine" in k&&k.tag===ty.Coroutine)return new Slots(k.tag,undefined,undefined,k.Coroutine);
    return new Slots(k.tag,undefined,undefined,undefined);
}
export function data(k:Kind){return new DataType(shape(k)) as DataType&Ty<T>;}
function unitKind(tag:Exclude<ty,ty.Tuple|ty.Array|ty.Coroutine>){return new DataType(new Slots(tag,undefined,undefined,undefined)) as DataType&Ty<T>;}
const unit=data({tag:ty.Tuple,Tuple:[]}),integer=unitKind(ty.Int),empty=unitKind(ty.Never),fn=unitKind(ty.FnDef);
const adt=unitKind(ty.Adt),unknown=unitKind(ty.Param);
class Count{
    try_to_target_usize(){return 0n;}
}
const array=data({tag:ty.Array,Array:[integer,new Count()]});
class Typing{
    as_query_input(value:Ty<T>){return {typing_env:env,value};}
}
const env=new Typing() as Typing&TypingEnv<T>;
class Layout{
    is_zst(){return true;}
}
export class Context{
    decl=fn;
    queries=0;
    type_of(key:DefId){if(key!==id)throw TypeError();return this.decl;}
    layout_of(q:{typing_env:TypingEnv<T>,value:Ty<T>}){
        this.queries++;
        if(q.typing_env!==env)throw Error("typing env");
        if(q.value===adt)return new Layout();
        if(q.value===unknown)return null;
        throw Error("redundant layout");
    }
    is_async_drop_in_place_coroutine(d:DefId){return d===id;}
}
export class Address implements Place<T>{
    readonly local;
    readonly projection:Place<T>["projection"];
    constructor(i:number,indirect=false){
        this.local=Local.new(i);
        this.projection=indirect?[{kind:"Deref"}]:[];
    }
    is_indirect(){return this.projection.length>0;}
    ty(decls:LocalDecls<T>){return decls[this.local>>>0];}
}
export class Copy{
    readonly tag="Copy";
    constructor(readonly payload:Address){}
    ty(decls:LocalDecls<T>){return this.payload.ty(decls).ty;}
}
class Source{
    readonly kind="Use";
    constructor(readonly Use:[Operand<T>,WithRetag]){}
    is_safe_to_remove(){return true;}
}
type Slot=Statement<T>;
export function stmt(k:Slot["kind"]):Slot{return new Stmt<T>(info,k,[]) as Slot;}
function assign(p:Address,op:Operand<T>){
    const k={kind:"Assign" as const,Intrinsic:undefined,Assign:new Assignment(p,new Source([op,WithRetag.No])),StorageLive:undefined,StorageDead:undefined,AscribeUserType:undefined};
    return stmt(k);
}
class Exit{source_info=info;kind=TerminatorKind.Return;}
class Entry implements Block<T>{
    after_last_stmt_debuginfos=[];
    terminator=new Exit();
    constructor(readonly statements:Slot[]){}
}
class Blocks{
    count=0;
    constructor(readonly entry:Entry){}
    as_mut_preserves_cfg(){this.count++;return this;}
    iter_enumerated_mut(){return [{bb:BasicBlock.new(0),data:this.entry}];}
}
const symbol={} as Symbol;
class DebugInfo implements VarDebugInfo<T>{
    get name(){return symbol;}
    source_info=info;
    argument_index=null;
    composite=null;
    constructor(public value:VarDebugInfo<T>["value"]){}
}
class DebugList{
    private rows:DebugInfo[]=[];
    push(info:DebugInfo){this.rows.push(info);}
    iter(){return this.rows;}
}
export class Frame implements Body<T>{
    source={def_id(){return id;}};
    typing_env(){return env;}
    local_decls=[{ty:unit},{ty:integer},{ty:empty},{ty:fn},{ty:array},{ty:adt},{ty:unknown}];
    var_debug_info=new DebugList();
    private graph:Blocks;
    get basic_blocks(){return this.graph;}
    constructor(){
        const slots:Slot[]=[];
        this.graph=new Blocks(new Entry(slots));
        for(let i=0;i<this.local_decls.length;i++){
            const p=new Address(i);
            const value={kind:"Place" as const,Place:p,Const:undefined};this.var_debug_info.push(new DebugInfo(value));
            slots.push(assign(p,new Copy(p)),assign(new Address(i,true),new Copy(p)));
            const live={kind:"StorageLive" as const,Intrinsic:undefined,Assign:undefined,StorageLive:p.local,StorageDead:undefined,AscribeUserType:undefined};
            const dead={kind:"StorageDead" as const,Intrinsic:undefined,Assign:undefined,StorageLive:undefined,StorageDead:p.local,AscribeUserType:undefined};
            slots.push(stmt(live),stmt(dead));
        }
        const c={tag:"Constant" as const,payload:{user_ty:null,span,const_:Const.Val(ConstValue.ZeroSized,unit)}};
        slots.push(assign(new Address(0),c));
        const ind=new Address(0,true);
        type Note=Extract<Slot["kind"],{kind:"AscribeUserType"}>["AscribeUserType"];
        const note:Note=[[ind,{} as Note[0][1]],{} as Note[1]];
        const ascribe={kind:"AscribeUserType" as const,Intrinsic:undefined,Assign:undefined,StorageLive:undefined,StorageDead:undefined,AscribeUserType:note};
        slots.push(stmt(ascribe));
        type Fake=Extract<Slot["kind"],{kind:"FakeRead"}>["FakeRead"];
        const pair:Fake=[{} as Fake[0],ind];
        const read={kind:"FakeRead" as const,Intrinsic:undefined,Assign:undefined,StorageLive:undefined,StorageDead:undefined,FakeRead:pair};
        slots.push(stmt(read));

    }
}
export function run(){
    const cx=new Context(),frame=new Frame();
    new RemoveZsts().run_pass(cx as TyCtxt<T>&Context,frame);
    const tags:string[]=[];
    for(const statement of frame.basic_blocks.entry.statements){
        const k=statement.kind;
        tags.push(k.kind==="Assign"&&k.Assign.rvalue.kind==="Use"?k.Assign.rvalue.Use[0].tag:k.kind);
    }
    for(const d of frame.var_debug_info.iter())tags.push(d.value.kind);
    return tags.join(",");
}
if(import.meta.main)console.log(run());

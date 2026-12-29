import {check_pointers,BorrowedFieldProjectionMode as Mode,type PointerCheck} from "../output/rustc_mir_transform/src/check_pointers";
import {Assert,Terminator,Place,ty,type InputPlace,BasicBlockData,type BasicBlock,type TyCtxt,type Body,type LocalDecls,type Local,type LocalDecl,type TypingEnv,type Statement,type Ty,type PlaceContext,type SourceInfo,type ThinVec} from "../output/rustc_mir_transform/src/check_pointers.api";
import {span,region} from "./mir-handles";
import {LanguageItems,LangItem} from "../output/rustc_attr_ir/src/lang_items";
import type {SourceScope} from "types/rustc_middle/mir";
import type {FieldIdx} from "types/rustc_abi";
type T=unknown;
const info:SourceInfo={scope:0 as SourceScope,span};
const env={} as TypingEnv<T>;
class Slots<K extends ty,R,A>{
    constructor(readonly tag:K,readonly RawPtr:R,readonly Array:A){}
}
export class Type{
    constructor(readonly value:ReturnType<Ty<T>["kind"]>,readonly sized=true){}
    kind(){return this.value;}
    is_sized(tcx:TyCtxt<T>,typing:TypingEnv<T>){
        if(typing!==env)throw Error("env");
        return this.sized;
    }
}
export const field=new Type(new Slots(ty.Int,undefined,undefined)) as Type&Ty<T>;
export const obj=new Type(new Slots(ty.Adt,undefined,undefined)) as Type&Ty<T>;
export function raw(t:Ty<T>){return new Type(new Slots(ty.RawPtr,[t,{tag:"Not"}] as const,undefined)) as Type&Ty<T>;}
class Address implements InputPlace<T>{
    readonly local=0 as Local;
    readonly projection:InputPlace<T>["projection"];
    constructor(deref:boolean){
        this.projection=deref?[{kind:"Deref"},{kind:"Field",Field:[0 as FieldIdx,field]}]:[];
    }
    is_indirect(){return this.projection.length>0;}
    ty(decls:LocalDecls<T>,tcx:TyCtxt<T>){
        cx.fields++;
        if(tcx!==cx||decls.local_decls().length===0||!this.projection.length)throw Error("place");
        return {ty:field};
    }
}
class Cx implements TyCtxt<T>{
    fields=0;
    items=LanguageItems.new();
    lang_items(){return this.items;}
}
export const cx=new Cx();
cx.items.set(LangItem.PanicImpl,{krate:1,index:1});
const direct=new Address(false),pointer=new Address(true);
class Pair<K>{constructor(readonly lhs:Address,readonly rvalue:K){}}
class Write<K>{readonly kind="Assign";constructor(readonly Assign:Pair<K>){}}
class Slot<K>{source_info=info;debuginfos=[];constructor(readonly kind:Write<K>){}}
class Load{readonly tag="Copy";constructor(readonly payload:Place<T>){}}
function assign(lhs:Address,p:Address):Statement<T>{
    return new Slot(new Write(new Pair(lhs,{kind:"Ref",Ref:[region,{tag:"Shared"},p]})));
}
class Stmts {
    constructor(readonly raw:Statement<T>[]){}
    split_off(at:number):Stmts{return new Stmts(this.raw.splice(at));}
    push(v:Statement<T>){this.raw.push(v);}
}
class Decl {constructor(readonly ty:Ty<T>){}}
class Locals{
    raw:LocalDecl<T>[]=[];
    local_decls(){return this.raw;}
    push(value:LocalDecl<T>):Local{return (this.raw.push(value)-1) as Local;}
}
class Return {readonly tag="Return";}
class Graph{
    raw:BasicBlockData<T>[]=[];
    as_mut(){return this;}
    indices(){const list=Array.from({length:this.raw.length},(_,i)=>i as BasicBlock);return {rev(){return list.reverse();}};}
    push_with(factory:(id:BasicBlock,blocks:readonly BasicBlockData<T>[])=>BasicBlockData<T>){
        const id=this.raw.length as BasicBlock;
        this.raw.push(factory(id,this.raw));
        return id;
    }
}
export class Frame implements Body<T>{
    typing_env(){return env;}
    local_decls=new Locals();
    basic_blocks=new Graph();
    constructor(t:Ty<T>){
        this.local_decls.push(new Decl(t));
        this.basic_blocks.raw.push(BasicBlockData.new_stmts<T>(new Stmts([assign(pointer,pointer),assign(direct,pointer)]),new Terminator<T>(info,new Return()),true));
    }
}
export const found:Ty<T>[]=[];
export function insert(tcx:TyCtxt<T>,q:Place<T>,t:Ty<T>,context:PlaceContext,decls:LocalDecls<T>,stmts:ThinVec<Statement<T>>,source:SourceInfo):PointerCheck<T>{
    if(tcx!==cx||source!==info||q.is_indirect()||q.ty(decls,tcx).ty!==decls.local_decls()[0].ty)throw Error("pointer root");
    found.push(t);
    stmts.push(assign(direct,direct));
    return {cond:new Load(q),assert_kind:{tag:"NullReferenceConstructed"}};
}
export function run(mode:Mode){
    cx.fields=0;
    found.length=0;
    const frame=new Frame(raw(obj));
    const original=frame.basic_blocks.raw[0].terminator;
    check_pointers(cx,frame,[],insert,mode);
    const tags:string[]=[];
    for(const data of frame.basic_blocks.raw){
        if(!(data.terminator instanceof Terminator))throw Error("missing terminator");
        const k=data.terminator.kind;
        if(k instanceof Return) {
            if(data.terminator!==original||k.tag!=="Return")throw Error("unexpected return");
            tags.push(data.statements.raw.length+":"+k.tag);
            continue;
        }
        if(!(k instanceof Assert)||k.tag!=="Assert"||data.terminator===original)throw Error("expected assert");
        tags.push(data.statements.raw.length+":"+k.target);
    }
    return tags.join(",")+"|"+found.map(t=>t===obj?"P":"F").join("")+"|"+cx.fields;
}
if(import.meta.main)console.log(run(Mode.FollowProjections),run(Mode.NoFollowProjections));

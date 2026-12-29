import {CheckAlignment} from "../output/rustc_mir_transform/src/check_alignment";
import {CheckNull} from "../output/rustc_mir_transform/src/check_null";
import {LangItem} from "../output/rustc_attr_ir/src/lang_items.LangItem";
import {Reason,ValueRow,Pair,Assignment,TempStatement,Constant,Align,type Ty,type TyCtxt} from "../output/rustc_mir_transform/src/check_pointers.checks";
import {Place,PlaceTy,Assert,type Local,type Statement,type InputPlace} from "../output/rustc_mir_transform/src/check_pointers.api";
import type {Span,GenericArgs,Const,SourceScope} from "../output/rustc_middle/src/mir/mod.walk";
import type {ConstValue,UnevaluatedConst} from "../output/rustc_middle/src/mir/consts.types";
import type {TyCtxt as Base} from "../output/rustc_mir_transform/src/@pass_manager";
import {LanguageItems,type DefId} from "../output/rustc_attr_ir/src/lang_items";
import {ty} from "../output/rustc_mir_transform/src/check_pointers.api";
import {BasicBlockData,Terminator,type LocalDecl,type BasicBlock} from "../output/rustc_mir_transform/src/check_pointers.api";
import {span,region} from "./mir-handles";
type T=unknown;
const source_info={scope:0 as SourceScope,span};
class Slots<K extends ty,R,A>{
    constructor(readonly tag:K,readonly RawPtr:R,readonly Array:A){}
}
export class Type{
    constructor(readonly value:ReturnType<Ty<T>["kind"]>,readonly sized=true){}
    kind(){return this.value;}
    is_sized(tcx:TyCtxt<T>,typing:TypingEnv<T>){
        if(typing!==rawEnv)throw Error("env");
        return this.sized;
    }
}
export const field=new Type(new Slots(ty.Int,undefined,undefined)) as Type&Ty<T>;
export const obj=new Type(new Slots(ty.Adt,undefined,undefined)) as Type&Ty<T>;
export function raw(t:Ty<T>){return new Type(new Slots(ty.RawPtr,[t,{tag:"Not"}] as const,undefined)) as Type&Ty<T>;}

const unit=raw(field),usize=raw(obj),bool=raw(unit),i8=raw(usize),u8=raw(bool);
import {Scalar} from "../output/rustc_middle/src/mir/interpret/value.uint";
function number(n:bigint,bytes:number){
    const int=Scalar.from_uint({into(){return n;}},{
        bytes(){return bytes;},
        bits(){return bytes*8;},
        truncate(v:bigint){return BigInt.asUintN(bytes*8,v);}
    });
    if(int.data!==n)throw Error("target scalar");
    return int;
}
class NumberValue{
    readonly tag="Scalar";
    constructor(readonly data:ReturnType<typeof number>){}
}
class Constants {
    constructor(private make:Methods){}
    Scalar(n:ReturnType<typeof number>){return new NumberValue(n);}
    from_target_usize(n:bigint,cx:TyCtxt<T>){return this.Scalar(this.make.from_target_usize(n,cx));}
}
interface NumberValue extends ConstValue{}
class Params{
    constructor(readonly items:readonly {tag:"Type",data:Ty<T>}[]){}
}
interface Params extends GenericArgs<T>{}
class Unresolved{
    constructor(readonly def:DefId,readonly args:GenericArgs<T>){}
    readonly promoted=null;
}
interface Unresolved extends UnevaluatedConst<T>{}
class Methods {
    constructor(private ctx:Ctx){}
    new_imm_ptr(cx:TyCtxt<T>,t:Ty<T>){if(cx!==this.ctx||t!==unit)throw Error("ptr");return raw(t);}
    from_target_usize(n:bigint,cx:TyCtxt<T>){
        if(cx!==this.ctx)throw Error("target");
        this.ctx.numbers.push(n);
        return number(n,8);
    }
    Val(value:ConstValue,t:Ty<T>):Const<T>{return {tag:"Val",data:[value,t]};}
    from_bool(cx:TyCtxt<T>,flag:boolean){
        if(cx!==this.ctx||!flag)throw Error("boolean");
        this.ctx.trues++;
        return this.Val(new NumberValue(number(1n,1)),bool);
    }
    unevaluated_constant(cx:TyCtxt<T>,def:DefId,args:GenericArgs<T>,s:Span){
        if(cx!==this.ctx||s!==span||!(args instanceof Params)||args.items.length!==1||args.items[0].tag!=="Type")throw Error("constant");
        this.ctx.events.push(def.index+":"+(args.items[0].data===field?"field":"root"));
        return new Constant<T>({span:s,user_ty:null,const_:{tag:"Unevaluated",data:[new Unresolved(def,args),usize]}});
    }
}
interface Ctx extends Base<T>{}
class Ctx {
    readonly numbers:bigint[]=[];
    readonly events:string[]=[];
    trues=0;
    limit=Align.MAX;
    sess={target:{max_reliable_alignment:()=>this.limit}} as TyCtxt<T>["sess"];
    readonly Ty=new Methods(this);
    readonly Operand=this.Ty;
    readonly Const=this.Ty;
    readonly ConstValue=new Constants(this.Ty);
    readonly Scalar=this.Ty;
    readonly PlaceTy={projection_ty(p:PlaceTy<T>,cx:TyCtxt<T>,e:Projection<"Field",[FieldIdx,Ty<T>]>|Projection<"Deref",undefined>){
        if(cx!==tcx)throw Error("cx");
        if(e.kind==="Field")return PlaceTy.from_ty<T>(e.Field[1]);
        const k=p.ty.kind();
        if(k.tag!==ty.RawPtr)throw Error("expected raw pointer");
        return PlaceTy.from_ty<T>(k.RawPtr[0]);
    }};
    readonly types={unit,usize,bool,i8,u8};
    readonly items:LanguageItems;
    constructor(){
        const items=LanguageItems.new();this.items=items;
        items.set(LangItem.PanicImpl,{index:1,krate:0});
        items.set(LangItem.AlignOf,{index:2,krate:0});
        items.set(LangItem.SizeOf,{index:3,krate:0});
    }
    lang_items(){return this.items;}
    mk_args(items:readonly {tag:"Type",data:Ty<T>}[]){return new Params(items);}
    require_lang_item(k:LangItem,s:Span){const d=this.items.get(k);if(!d||s!==span)throw Error("lang item");return d;}
}
import type {FieldIdx} from "types/rustc_abi";
class Projection<K extends string,F>{
    constructor(readonly kind:K,readonly Field:F){}
    is_indirect(){return this.kind==="Deref";}
}
function place(indirect:boolean){
    const deref=new Projection("Deref",undefined);
    const access=new Projection("Field",[0 as FieldIdx,field] satisfies [FieldIdx,Ty<T>]);
    return new Place<T>({local:0 as Local,projection:indirect?[deref,access]:[]});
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
class Frame{
    basic_blocks=new Graph();
    local_decls=new Locals();
    typing_env(){return rawEnv;}
    constructor(t:Ty<T>){this.local_decls.push(new Decl(t));}
}
import type {TypingEnv} from "../output/rustc_mir_transform/src/check_pointers.api";
const rawEnv={} as TypingEnv<T>;
function body(borrow:boolean,t:Ty<T>=obj){
    const b=new Frame(raw(t));
    const lhs=place(!borrow);
    const rvalue:Extract<Statement<T>["kind"],{kind:"Assign"}>["Assign"]["rvalue"]=borrow?
        new ValueRow("Ref",undefined,undefined,undefined,[region,{tag:"Shared"},place(true)] satisfies [typeof region,{tag:"Shared"},Place<T>],undefined):
        new ValueRow("Discriminant",undefined,undefined,undefined,undefined,place(false));
    b.basic_blocks.raw.push(BasicBlockData.new_stmts<T>(new Stmts([new TempStatement(source_info,new Assignment(new Pair(lhs,rvalue)))]),new Terminator<T>(source_info,new Return()),true));
    return b;
}
const tcx=new Ctx(),nulls=new CheckNull<T>(),alignment=new CheckAlignment<T>();
function verify(b:Frame,tag:string,n:number,locals:number){
    const blocks=b.basic_blocks.raw,k=blocks[0].terminator.kind;
    if(blocks.length!==2||!(k instanceof Assert)||!(k.msg instanceof Reason)||k.msg.tag!==tag||!k.expected||Number(k.target)!==1||k.cond.tag!=="Copy"||
        Number(k.cond.payload.local)!==locals||blocks[0].statements.raw.length!==n||b.local_decls.raw.length!==locals+1)
        throw Error("invalid check "+tag);
    const ops:string[]=[];
    for(const s of blocks[0].statements.raw){
        if(s.kind.kind!=="Assign"||s.source_info!==source_info)throw Error("assignment");
        ops.push(s.kind.Assign.rvalue.kind);
    }
    if(ops.slice(0,2).join()!=="Cast,Cast")throw Error("missing cast");
    return ops.join();
}
const borrowed=body(true),stored=body(false);
nulls.run_pass(tcx,borrowed);
nulls.run_pass(tcx,stored);
if(verify(borrowed,"NullReferenceConstructed",5,5)!=="Cast,Cast,BinaryOp,BinaryOp,UnaryOp")throw Error("borrow");
verify(stored,"NullPointerDereference",6,6);
const aligned=body(true),masked=body(false);
alignment.run_pass(tcx,aligned);
tcx.limit=Align.FOUR;
alignment.run_pass(tcx,masked);
verify(aligned,"MisalignedPointerDereference",5,5);
verify(masked,"MisalignedPointerDereference",6,5);
const trivial=body(false,u8);
alignment.run_pass(tcx,trivial);
if(trivial.basic_blocks.raw.length!==1||tcx.events.join()!=="3:root,2:field,2:root"||tcx.trues!==1||
    tcx.numbers.join()!=="0,0,1,0,1,3,0")throw Error("constants");
// Revisit all temporaries and the original reference on the same CFG.
tcx.limit=Align.MAX;
alignment.run_pass(tcx,borrowed);
const chain=borrowed.basic_blocks.raw;
const first=chain[0].terminator.kind,second=chain[1].terminator.kind;
if(chain.length!==3||!(first instanceof Assert)||!(second instanceof Assert)||
    Number(first.target)!==1||Number(second.target)!==2||
    chain[2].terminator.kind?.tag!=="Return"||chain[2].statements.raw.length!==1||
    chain[1].statements.raw.length!==5||tcx.events.at(-1)!=="2:field")
    throw Error("combined checks");
console.log("checked");

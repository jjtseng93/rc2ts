import {provide} from "../output/rustc_ty_utils/src/nested_bodies";
import type {TyCtxt,Providers} from "../output/rustc_ty_utils/src/nested_bodies.api";
import {StmtKind as S,Kind,Expr,type Body,type BodyId,type Block,type Walk,type LocalDefId,Stmt,type HirId} from "../output/rustc_hir/src/intravisit.bodies";
import {InternedList,ItemLocalId} from "../src/host-api";
import {span} from "./hir-nodes";

export function local(n:number){return {local_def_index:n}}
export function hir(n:number):HirId{return {owner:{def_id:local(n)},local_id:new ItemLocalId(n)}}
export function expr(kind:Kind):Expr{return new Expr(hir(0),kind,span)}
export function leaf(){return expr(Kind.Lit({name:"甲🦀"}))}
export function lambda(n:number){
    return expr(Kind.Closure(local(n),[{}],{inputs:[]},{hir_id:hir(n)}));
}
export function constant(n:number){
    return expr(Kind.ConstBlock({hir_id:hir(0),body:{hir_id:hir(n)},def_id:local(n)}));
}
export function block(stmts:Stmt[],value:Expr|null):Block{
    return {stmts,expr:value,hir_id:hir(0),span,targeted_by_break:false,rules:0};
}
export function statement(kind:Stmt["kind"]):Stmt{return new Stmt(hir(0),kind,span)}

export class Bodies implements TyCtxt<number>,Walk<number>{
    readonly intravisit=this;
    readonly log:string[]=[];
    readonly opened:number[]=[];
    readonly definitions=new Map<number,Body>();
    register(n:number,value:Expr){
        this.definitions.set(n,{value,params:[{hir_id:hir(n),pat:{},ty_span:span,span}]});
    }
    hir_body_owned_by(id:LocalDefId){
        const n=id.local_def_index;
        this.opened.push(n);
        const body=this.definitions.get(n);
        if(!body)throw Error("unexpected body "+n);
        return body;
    }
    hir_body_owner_def_id(id:BodyId){return id.hir_id.owner.def_id}
    typeck_root_def_id_local(id:LocalDefId){return local(id.local_def_index===99?99:1)}
    hir_body(id:BodyId){return this.hir_body_owned_by(id.hir_id.owner.def_id)}
    mk_local_def_ids(ids:readonly LocalDefId[]){return ids.length?new InternedList(ids):InternedList.empty()}
    walk_item(){this.log.push("item")}
    walk_generic_param(){this.log.push("generic")}
    walk_fn_decl(){this.log.push("decl")}
    walk_pat(){this.log.push("pat")}
    walk_generics(){this.log.push("generics")}
    walk_path_segment(){this.log.push("segment")}
    walk_unambig_ty(){this.log.push("type")}
    walk_unambig_const_arg(){this.log.push("count")}
    walk_qpath(){this.log.push("path")}
    walk_inline_asm(){this.log.push("asm")}
}
export class Table implements Providers{
    untouched=47;
    nested_bodies_within:Providers["nested_bodies_within"]=()=>{throw Error("unregistered provider")};
}
export function visit(tcx:Bodies){
    const providers=new Table();
    provide(providers);
    if(providers.untouched!==47)throw Error("overwrote another provider");
    return providers.nested_bodies_within(tcx,local(1));
}
export function sample(){
    const cx=new Bodies();
    const local_init=statement({tag:S.Let,_0:{hir_id:hir(0),init:lambda(2),pat:{},ty:null,els:block([],constant(5))}});
    const update=statement({tag:S.Semi,_0:expr(Kind.Assign(constant(6),lambda(7)))});
    const nested=statement({tag:S.Item,_0:{}});
    const last=expr(Kind.Call(lambda(8),[constant(99),lambda(9)]));
    cx.register(1,expr(Kind.Block(block([local_init,update,nested],last),null)));
    cx.register(2,expr(Kind.If(leaf(),constant(3),null)));
    cx.register(3,lambda(4));
    for(let n=4;n<=9;n++)cx.register(n,leaf());
    return cx;
}
export function ids(list:InternedList<LocalDefId>){
    const result:number[]=[];
    for(const id of [...list.as_slice()])result.push(id.local_def_index);
    return result.join(",");
}
if(import.meta.main){
    const cx=sample();
    console.log(ids(visit(cx)));
    console.log(cx.opened.join(","));
    console.log(cx.log.join(","));
}

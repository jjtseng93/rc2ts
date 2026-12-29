import {MaybeLiveLocals,MaybeTransitiveLiveLocals,DefUse,LivenessTransferFunction} from "../output/rustc_mir_dataflow/src/impls/liveness";
import {Place,PlaceContext,MutatingUseContext as Mut,NonMutatingUseContext as Read,Location,type Local,type mir} from "../output/rustc_mir_dataflow/src/impls/liveness.api";
import type {SourceScope,StmtDebugInfo,LocalDecl} from "../output/rustc_middle/src/mir/mod.walk";
import {WithRetag} from "../output/rustc_middle/src/mir/syntax.WithRetag.enum";
import {span,ty} from "./mir-handles";

type T=unknown;
export const a=0 as Local,b=1 as Local,c=2 as Local;
const start=Location.START;
const source_info={span,scope:0 as SourceScope};
const decl:LocalDecl<T>={ty,source_info,user_ty:null};
const body={local_decls:[decl,decl,decl]};
export const basic=new MaybeLiveLocals<T>();
import {Projection} from "./mir-projection";
import type {FieldIdx} from "types/rustc_abi";
export class Address extends Place<T>{
    constructor(local:Local,projection:ConstructorParameters<typeof Place<T>>[0]["projection"]=[]){
        super({local,projection});
    }
    as_local(){return this.projection.length?null:this.local;}
}
export const left=new Address(a),right=new Address(b);
const indexed=new Address(a,[new Projection("Index",undefined,c)]);
const field=new Address(a,[new Projection("Field",[0 as FieldIdx,ty] satisfies [FieldIdx,typeof ty],undefined)]);
const indirect=new Address(b,[new Projection("Deref",undefined,undefined)]);
type Copy={tag:"Copy";payload:Address};
class Use{
    readonly kind="Use";
    readonly Use:[Copy,WithRetag];
    constructor(addr:Address,readonly safe:boolean){
        this.Use=[{tag:"Copy",payload:addr},WithRetag.No];
    }
    is_safe_to_remove(){return this.safe;}
}
class Store{
    readonly kind="Assign";
    readonly Assign;
    constructor(lhs:Address,src:Address,safe:boolean,readonly keep:boolean){
        this.Assign={lhs,rvalue:new Use(src,safe)};
    }
    as_debuginfo():StmtDebugInfo<T>|null{
        return this.keep?{kind:"AssignRef",AssignRef:[this.Assign.lhs.local,this.Assign.rvalue.Use[0].payload]}:null;
    }
}
export function assignment(lhs:Address,src:Address,safe=true,keep=false):mir.Statement<T>{
    return {kind:new Store(lhs,src,safe,keep),source_info,debuginfos:[]};
}
class Call<K extends "Call"|"Yield">{
    readonly Yield;
    constructor(readonly tag:K,readonly Call:Address){this.Yield=Call;}
    for_each(f:(p:Address)=>void){f(this.Call);}
}
export function run(){
    const live=basic.bottom_value(body);
    basic.initialize_start_block(body,live);
    if(!live.is_empty())throw Error("not bottom");
    const visitor=new LivenessTransferFunction(live),store=PlaceContext.MutatingUse(Mut.Store);
    visitor.visit_place(left,store,start);
    visitor.visit_place(indexed,store,start);
    visitor.visit_place(field,store,start);
    if(!live.contains(c)||live.contains(a))throw Error("projection");
    visitor.visit_place(indirect,store,start);
    if(!live.contains(b))throw Error("dereference");
    visitor.visit_place(right,PlaceContext.MutatingUse(Mut.Call),start);
    visitor.visit_place(right,PlaceContext.MutatingUse(Mut.AsmOutput),start);
    visitor.visit_place(right,PlaceContext.MutatingUse(Mut.Yield),start);
    if(!live.contains(b))throw Error("early def");
    basic.apply_call_return_effect(live,start.block,new Call("Call",right));
    if(live.contains(b))throw Error("late def");
    const write=assignment(left,right);
    basic.apply_primary_terminator_effect(live,{source_info,kind:{tag:"Return"}},start);
    if(!live.contains(a))throw Error("return");
    basic.apply_primary_statement_effect(live,write,start);
    if(live.contains(a)||!live.contains(b))throw Error("copy");
    basic.apply_call_return_effect(live,start.block,new Call("Yield",right));
    if(live.contains(b))throw Error("resume");
    const always=basic.bottom_value(body),debug=basic.bottom_value(body);
    const transitive=MaybeTransitiveLiveLocals.new<T>(always,debug);
    const state=transitive.bottom_value(body);
    transitive.initialize_start_block(body,state);
    transitive.apply_primary_statement_effect(state,write,start);
    if(!state.is_empty())throw Error("dead store");
    transitive.apply_primary_terminator_effect(state,{source_info,kind:{tag:"Return"}},start);
    transitive.apply_primary_statement_effect(state,write,start);
    if(state.contains(a)||!state.contains(b))throw Error("live store");
    transitive.apply_call_return_effect(state,start.block,new Call("Call",right));
    if(!state.is_empty())throw Error("call");
    always.insert(a);
    transitive.apply_primary_statement_effect(state,write,start);
    if(!state.contains(b))throw Error("borrowed");
    if(DefUse.for_place(Place.from(c),PlaceContext.NonMutatingUse(Read.Copy))!==DefUse.Use)throw Error("local");
    return [basic.NAME,transitive.NAME].join("/");
}
if(import.meta.main)console.log(run());

import {RemoveNoopLandingPads,find_noop_landing_pads_for_instance as find} from "../output/rustc_mir_transform/src/remove_noop_landing_pads";
import {Instruction} from "./patch-blocks";
import type {BasicBlockData,Body,Terminator,Ty,TyCtxt} from "../output/rustc_mir_transform/src/remove_noop_landing_pads.api";
import {BasicBlockData as Data,BasicBlock,Local,LocalDecl,TerminatorKind,SourceInfo,StatementKind} from "../output/rustc_mir_transform/src/patch.inputs";
import type {UnwindAction} from "types/rustc_middle/mir/syntax";
import {Instance,CallKind} from "../output/rustc_middle/src/ty/instance.mir";
import type {EarlyBinder} from "../output/rustc_middle/src/ty/instance.bind";
import {DUMMY_SP,LangItem,TypingEnv,type DefId} from "../output/rustc_middle/src/ty/instance.names";
import {DefKind,TypeVisitor,type TyCtxt as Query} from "../output/rustc_middle/src/ty/instance.resolve.inputs";

import {SliceView} from "../src/collection-bi";
import {span,ty as handle} from "./mir-handles";

type T=unknown;
type Action=NonNullable<ReturnType<Terminator<T>["unwind_mut"]>>["value"];
type Kind=Terminator<T>["kind"];
const info=SourceInfo.outermost(span);
const bb=(n:number)=>BasicBlock.new(n);
const id:DefId={index:0 as DefId["index"],krate:0 as DefId["krate"],debug(){return "DefId(0)";},is_local(){return true;}};
class Arg implements Ty<T>{
    visit_with(v:TypeVisitor<Query<T>>){v.visit_ty(this);}
    super_visit_with(_visitor:TypeVisitor<Query<T>>){ }
    value=3;
    debug(){return "T";}
    into(){return this;}
    ty_adt_def(){return null;}
    has_rigid_aliases(){return false;}
    has_non_rigid_aliases(){return false;}
    has_type_flags(){return false;}
    has_opaque_types(){return false;}
    fold_with(){return this;}
}
const value=new Arg();
class Args{
    visit_with(v:TypeVisitor<Query<T>>){for(const item of this.items)v.visit_ty(item);}
    constructor(readonly items:Arg[]){}
    debug(){return "[]";}
    is_empty(){return this.items.length===0;}
    has_escaping_bound_vars(){return false;}
}
const args=new Args([]);
class Def{readonly tag="Shim";constructor(readonly shim:Shim){}}
class Resolved{readonly args=args;constructor(readonly def:Def){} def_id(){return this.def.shim.def_id();}}
class Response{readonly ok=true;constructor(readonly value:Resolved){}}
class Shim{
    readonly tag="DropGlue";
    constructor(readonly ty:Ty<T>|null){}
    def_id(){return id;}
    has_polymorphic_mir_body(){return false;}
}
class Diag{emit_fatal():never{throw Error("type limit");}}
interface Context extends TyCtxt<T>{}
class Context{
    resolutions=0;
    live=false;
    sess={opts:{unstable_opts:{enforce_type_length_limit:false}}} as TyCtxt<T>["sess"];
    normalize_erasing_regions():never{throw Error("unexpected normalization");}
    dcx(){return new Diag();}
    def_span(){return DUMMY_SP;}
    def_path_str_with_args(){return "drop";}
    type_length_limit(){return this;}
    value_within_limit(n:bigint){return n<=8n;}
    emit_fatal():never{throw Error("type limit");}
    instantiate_and_normalize_erasing_regions<V>(a:Args,env:TypingEnv<T>,v:EarlyBinder<T,V>){
        if(a!==args||env.typing_mode[0]!=="Codegen")throw Error("normalization");
        return v.value;
    }
    mk_args(a:Arg[]){return new Args(a);}
    require_lang_item(lang:LangItem){if(lang!==LangItem.DropGlue)throw Error("lang item");return id;}
    def_kind(){return {tag:DefKind.Fn as const,has_codegen_attrs(){return true;}};}
    erase_and_anonymize_regions(input:unknown){return input;}
    resolve_instance_raw(q:{value:[DefId,Args]}){
        if(q.value[0]!==id||q.value[1].items[0]!==value)throw Error("query");
        this.resolutions++;
        return new Response(new Resolved(new Def(new Shim(this.live?value:null))));
    }
}
class Place{
    local=Local.new(0);
    projection=[];
    ty(body:Body<T>,tcx:TyCtxt<T>){
        if(body.source.def_id()!==id||tcx!==cx)throw Error("wrong place context");
        return {ty:value};
    }
}
class Edges{
    lo=0;
    hi;
    constructor(private rows:BasicBlock[]){this.hi=rows.length;}
    readonly all=(f:(b:BasicBlock)=>boolean)=>{while(this.lo<this.hi){if(!f(this.rows[this.lo++]))return false;}return true;}
    next(){return this.hi===this.lo?null:this.rows[this.lo++];}
    next_back(){return this.hi===this.lo?null:this.rows[--this.hi];}
    rev(){return new SliceView(this.rows.slice(this.lo,this.hi)).iter().map(v=>v).rev();}
    [Symbol.iterator](){return this.rows.slice(this.lo,this.hi).values();}
}
export class Exit implements Terminator<T>{
    source_info=info;
    constructor(public kind:Kind){}
    successors(){
        const k=this.kind,targets:BasicBlock[]=[];
        if(k.tag==="Drop"||k.tag==="Goto")targets.push(k.target);
        if(k.tag==="Drop"){
            const unwind=k.unwind as UnwindAction&Action;
            if(unwind.tag==="Cleanup")targets.push(unwind.data);
        }
        return new Edges(targets);
    }
    successors_mut(f:(target:BasicBlock)=>BasicBlock){
        const k=this.kind;
        if(k.tag==="Drop"||k.tag==="Goto")k.target=f(k.target);
        if(k.tag==="Drop"){
            const unwind=k.unwind as UnwindAction&Action;
            if(unwind.tag==="Cleanup")unwind.data=f(unwind.data);
        }
    }
    unwind_mut(){
        const k=this.kind;
        if(k.tag!=="Drop")return null;
        return new Slot(k);
    }
}
class Slot{
    constructor(private readonly drop:{unwind:UnwindAction}){}
    get value():Action{return this.drop.unwind as UnwindAction&Action;}
    set value(v:Action){this.drop.unwind=v as Action&UnwindAction;}
}
export class Block implements BasicBlockData<T>{
    after_last_stmt_debuginfos=[];
    terminator;
    is_cleanup=true;
    mono_successors(){return this.terminator.successors();}
    constructor(kind:Kind,public statements:BasicBlockData<T>["statements"]=[]){
        this.terminator=new Exit(kind);
    }
}
class Blocks{
    rows:Data<T>[]=[];
    constructor(data:Block[]){
        for(const row of data)this.rows.push(new Data(row.statements,[],{source_info:row.terminator.source_info,kind:row.terminator.kind},row.is_cleanup));
    }
    at(i:BasicBlock){
        const row=this.rows[i>>>0];
        // An edit can append a new resume block, so derive every view from
        // the current block table. Preserve the mutable edge objects.
        const view=new Block(row.terminator.kind as Kind,row.statements as BasicBlockData<T>["statements"]);
        view.is_cleanup=row.is_cleanup;
        view.terminator.source_info=row.terminator.source_info;
        return view;
    }
    len(){return this.rows.length;}
    // The constructor takes its blocks in their cached reverse-postorder.
    reverse_postorder(){
        const ids:BasicBlock[]=[];
        for(let i=0;i<this.rows.length;i++)ids.push(bb(i));
        return new SliceView(ids);
    }
    iter_enumerated(){
        const entries:{block:Block,bb:BasicBlock}[]=[];
        for(let i=0;i<this.rows.length;i++)entries.push({block:this.at(bb(i)),bb:bb(i)});
        return entries;
    }
    as_mut(){return this.rows;}
    as_mut_preserves_cfg(){return this.rows;}
}
export class Frame implements Body<T>{
    source={def_id(){return id;}};
    span=span;
    local_decls=[LocalDecl.new(handle,span)];
    basic_blocks;
    constructor(rows:Block[]){this.basic_blocks=new Blocks(rows);}
    at(i:BasicBlock){return this.basic_blocks.at(i);}
    clone_kind():never{throw Error("unexpected cloning");}
}
export const cx=new Context();
export function drop(n:number,cleanup:Action){
    const kind={tag:"Drop" as const,data:undefined,target:bb(n),loop_hint_attrs:undefined,discr:undefined,targets:undefined,cond:undefined,expected:undefined,msg:undefined,unwind:cleanup as UnwindAction&Action,place:new Place(),replace:false,drop:null,operands:undefined,func:undefined}; return new Block(kind);
}
export function run(){
    cx.resolutions=0;
    const first=drop(1,{tag:"Cleanup",data:bb(2)}),end=new Block(TerminatorKind.Return);
    first.is_cleanup=end.is_cleanup=false;
    const jump=new Block(TerminatorKind.Goto(bb(3),[]));
    const final=new Block(TerminatorKind.UnwindResume,[new Instruction(info,StatementKind.Nop)]);
    const frame=new Frame([first,end,jump,final]);
    const unwind={tag:"Unreachable",data:undefined} as const;
    const monoFrame=new Frame([first,end,drop(3,unwind),final]);
    const mono=Instance.new_raw<T>(id,args),env=TypingEnv.fully_monomorphized<T>();
    const shim=new Instance<T>({def:new CallKind<T>("Shim",new Shim(null)),args});if(shim.args_for_mir_body()!==null)throw Error("shim");
    cx.live=false;
    const none=find<T>(cx,monoFrame,mono,env);
    cx.live=true;
    const live=find<T>(cx,monoFrame,mono,env);
    if(!none.contains(bb(2))||live.contains(bb(2))||live.contains(bb(0))||!live.contains(bb(3)))throw Error("drop");
    new RemoveNoopLandingPads<T>().run_pass(cx,frame);
    const k=first.terminator.kind;
    if(k.tag!=="Drop"||first.terminator.unwind_mut()?.value.tag!=="Continue")throw Error("unwind");
    const g=frame.at(bb(2)).terminator.kind;
    if(g.tag!=="Goto"||k.target!==bb(1))throw Error("edges");
    return [frame.basic_blocks.len(),g.target,frame.at(bb(4)).terminator.kind.tag,cx.resolutions].join(",");
}
if(import.meta.main)console.log(run());

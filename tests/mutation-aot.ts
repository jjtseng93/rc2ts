import type {UnwindAction} from "../output/rustc_middle/src/mir/syntax.types";
import {CheckConstItemMutation} from "../output/rustc_mir_transform/src/check_const_item_mutation";
import {CONST_ITEM_MUTATION,type Diagnostic,type HirId,type Span,type DefId,type TyCtxt,type LocalInfo,type TypingEnv,type ItemTy,type ConstTy} from "../output/rustc_mir_transform/src/check_const_item_mutation.api";
import {ReadBody,type Place,type Local,type PlaceElem,type Rvalue,type Statement,type TerminatorKind,type GenericArgs,type Operand,SourceInfo,Location,find_self_call} from "../output/rustc_middle/src/mir/mod.receiver";
import type {ConstValue} from "../output/rustc_middle/src/mir/consts.types";
import {MutBorrowKind} from "../output/rustc_middle/src/mir/syntax.MutBorrowKind.enum";
import {CallSource} from "../output/rustc_middle/src/mir/syntax.CallSource.enum";
import {OwnedVec} from "../src/collections";
import {span,ty,region} from "./mir-handles";

const source_info=SourceInfo.outermost(span),other={} as Span,method={} as Span,definition={} as Span;
const root={} as HirId,id={} as DefId,callee={} as DefId,env={} as TypingEnv<unknown>;
const target=Location.START.block,args={} as GenericArgs<unknown>;
class Context implements TyCtxt<unknown>,ItemTy<unknown>{
    drops=false;
    param=false;
    queries=0;
    ty={TypingEnv:{non_body_analysis(cx:Context,k:DefId){if(k!==id)throw Error("wrong id");cx.queries++;return env;}}};
    type_of(k:DefId){if(k!==id)throw Error("wrong type");return this;}
    instantiate_identity(){return this;}
    skip_norm_wip(){return this;}
    needs_drop(cx:Context,e:TypingEnv<unknown>){if(cx!==this||e!==env)throw Error("typing env");return this.drops;}
    has_param(){return this.param;}
    def_span(k:DefId){return k===callee?method:definition;}
    opt_associated_item(k:DefId){return k===callee?this:null;}
    is_method(){return true;}
    emitted:Diagnostic[]=[];
    spans:Span[]=[];
    emit_node_span_lint(lint:typeof CONST_ITEM_MUTATION,hir:HirId,site:Span,d:Diagnostic){
        if(lint!==CONST_ITEM_MUTATION||hir!==root||d.konst!==definition)throw Error("wrong lint or location");
        this.emitted.push(d);
        this.spans.push(site);
    }
}
class Data{
    lint_root=root;
    as_ref(){return this;}
    unwrap_crate_local(){return this;}
}
class Decl{
    ty=ty;
    user_ty=null;
    source_info=source_info;
    constructor(private readonly source:boolean){}
    local_info():LocalInfo{return this.source?{tag:"ConstRef",def_id:id}:{tag:"Boring"};}
}
class FixturePlace implements Place<unknown>{
    local:Local;
    constructor(index:number,readonly projection:PlaceElem<unknown>[]=[]){this.local=index as Local;}
    as_local(){return this.projection.length?null:this.local;}
    as_ref(){return {local:this.local,projection:this.projection};}
}
class FunctionType implements ConstTy<unknown>{
    kind(){return {tag:"FnDef" as const,def_id:callee,fn_args:this};}
    no_bound_vars(){return args;}
}
class FnValue{
    readonly tag="Val" as const;
    data:[ConstValue,typeof ty]=[{} as ConstValue,ty];
    ty(){return new FunctionType();}
}
const func:Operand<unknown>={tag:"Constant",payload:{span,user_ty:null,const_:new FnValue()}};
const zero=new FixturePlace(0),local=new FixturePlace(1),tmp=new FixturePlace(2),again=new FixturePlace(3);
const field=new FixturePlace(1,[{kind:"OpaqueCast",OpaqueCast:ty}]);
const indirect=new FixturePlace(1,[{kind:"Deref"}]),deref=new FixturePlace(2,[{kind:"Deref"}]);
function assign(lhs:FixturePlace,rvalue:Rvalue<unknown>):Statement<unknown>{
    return {source_info,debuginfos:[],kind:{kind:"Assign",Assign:{lhs,rvalue}}};
}
function borrow(p:FixturePlace):Rvalue<unknown>{
    return {kind:"Ref",Ref:[region,{tag:"Mut",kind:MutBorrowKind.Default},p]};
}
const empty:Rvalue<unknown>={kind:"Discriminant",Discriminant:zero};
const statements=[assign(field,empty),assign(indirect,empty),assign(tmp,borrow(local)),assign(again,borrow(deref))];
class ReceiverArgument { readonly tag="Move" as const; constructor(readonly payload:FixturePlace){} }
class MethodArgument { constructor(readonly node:ReceiverArgument){} }
const terminator={source_info:SourceInfo.outermost(other),kind:{
    tag:"Call",func,destination:zero,fn_span:span,call_source:CallSource.Normal,target,unwind:{} as UnwindAction,
    args:[new MethodArgument(new ReceiverArgument(again))],
} satisfies TerminatorKind<unknown>};
const body=new ReadBody<unknown>([{statements,after_last_stmt_debuginfos:[],terminator}],
    [{span,parent_scope:null,inlined:null,inlined_parent_scope:null,local_data:new Data()}],
    [new Decl(false),new Decl(true),new Decl(false),new Decl(false)],
    [{span,inferred_ty:ty}],OwnedVec.new(),span,null,null);
const cx=new Context(),lint=new CheckConstItemMutation<unknown>();
lint.run_lint(cx,body);
const [a,b]=cx.emitted;
if(cx.emitted.length!==2||a.tag!=="Modify"||b.tag!=="MutBorrow"||b.method_call!==method||
    cx.spans[0]!==span||cx.spans[1]!==other||!a.message.includes("modify")||!b.notes[0].includes("temporary"))
    throw Error("diagnostic");
const direct=find_self_call(cx,body,again.local,target);
if(!direct)throw Error("method");
const [,params]=direct;
if(params!==args)throw Error("direct self");
cx.drops=true;
statements.pop();
lint.run_lint(cx,body);
const [,,plain]=cx.emitted;
if(Number(cx.emitted.length)!==3||plain.tag!=="MutBorrow"||plain.method_call!==null||cx.spans[2]!==span)throw Error("drop or attribution");
cx.param=true;
const queries=cx.queries;
lint.run_lint(cx,body);
if(Number(cx.emitted.length)!==5||cx.queries!==queries)throw Error("generic");
console.log(cx.emitted.length);

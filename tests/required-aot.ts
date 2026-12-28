import {RequiredConstsVisitor} from "../output/rustc_mir_transform/src/required_consts";
import {ty, type Block,type Body,type TyCtxt,type InputConstOperand} from "../output/rustc_mir_transform/src/required_consts.api";
import {SourceInfo,type BasicBlock,type Span,type Local,type ConstOperand,type Ty} from "../output/rustc_middle/src/mir/mod.walk";
import type {TypeVisitor,TypeVisitable} from "../output/rustc_type_ir/src/visit.visitor";
import type {Instance} from "../output/rustc_middle/src/mir/traversal.imports";
import {SliceView} from "../src/collection-bi";
import type {DefId} from "types/rustc_span/def_id";
import type {ConstValue,UnevaluatedConst} from "types/rustc_middle/mir";
import type {WithRetag} from "types/rustc_middle/mir/syntax";
type L=1;
type Visitor=TypeVisitor<TyCtxt<L>>;
const aliasTy={} as Ty<L>,id={} as DefId;
function site(lo:number){return {lo} as Span&{lo:number};}
let log="";
class C {
    constructor(private alias:boolean,private escape:boolean,private child:ty.Const<L>|null){}
    visit_with(v:Visitor){v.visit_const(this);}
    super_visit_with(v:Visitor){log+="s";if(this.child)this.child.visit_with(v);}
    kind():ReturnType<ty.Const<L>["kind"]>{log+="k";return this.alias?{tag:ty.ConstKind.Alias,Alias:[0,this] as [number,C]}:{tag:ty.ConstKind.Param,Alias:undefined};}
    type_of(cx:TyCtxt<L>){log+="a";return this;}
    skip_normalization(){return aliasTy;}
    has_escaping_bound_vars(){log+="?";return this.escape;}
}
function ct(alias:boolean,escape:boolean,child:ty.Const<L>|null=null){return new C(alias,escape,child) as C&ty.Const<L>;}
const first=ct(true,false),second=ct(true,false),outer=ct(true,true,first);
class Clause{
    constructor(private value:ty.Const<L>){}
    visit_with(v:Visitor){v.visit_predicate(this);}
    super_visit_with(v:Visitor){this.value.visit_with(v);}
}
const refs:[TypeVisitable<TyCtxt<L>>,Span][]=[[new Clause(outer),site(12)],[new Clause(ct(false,false)),site(44)],[new Clause(second),site(13)]];
class Context{
    constructor(readonly enabled:boolean){}
    features(){return this;}
    gca_const_items(){return this.enabled;}
    clauses_of(def:DefId){if(def!==id)throw Error("wrong body");return this;}
    instantiate_identity(tcx:TyCtxt<L>){return refs;}
}
class Next{
    constructor(private nextTarget:number|null){}
    next(){const n=this.nextTarget;this.nextTarget=null;return n;}
    next_back(){return this.next();}
    *[Symbol.iterator](){for(let n=this.next();n!==null;n=this.next())yield n;}

}
class InputConst<K extends "Val"|"Unevaluated",V>{
    constructor(readonly tag:K,readonly data:[V,Ty<L>],readonly index:number){}
    is_required_const(){log+="c"+this.index;return this.tag==="Unevaluated";}
}
class InputOperand {
    readonly user_ty=null;
    constructor(readonly span:Span,readonly const_:InputConstOperand<L>["const_"]){}
}
function block(i:number,choice:boolean,target:BasicBlock|null):Block<L>{
    const span=site(i),source_info=SourceInfo.outermost(span);
    const constant=new InputOperand(span,choice?new InputConst("Unevaluated",[{} as UnevaluatedConst<L>,aliasTy],i):new InputConst("Val",[{} as ConstValue,aliasTy],i));
    const lhs={local:0 as Local,projection:[]};
    return {
        statements:[{source_info,debuginfos:[],kind:{kind:"Assign",Assign:{lhs,rvalue:{kind:"Use",Use:[{tag:"Constant",payload:constant},{} as WithRetag]}}}}],
        after_last_stmt_debuginfos:[],
        terminator:{kind:target===null?{tag:"Return"}:{tag:"Goto",target,loop_hint_attrs:[]},source_info,successors(){return new Next(target);}},
        mono_successors(cx:L,instance:Instance<L>){return new Next(target);}
    };
}
const data=[block(0,true,2 as BasicBlock),block(1,true,null),block(2,false,1 as BasicBlock),block(3,true,null)];
export class Input implements Body<L>{
    readonly basic_blocks=this;
    readonly source={def_id(){return id;}};
    items:ConstOperand<L>[]=[];
    set_required_consts(items:ConstOperand<L>[]){this.items=items;}
    at(bb:number){const value=data.at(bb);if(!value)throw Error("missing block");return value;}
    len(){return data.length;}
    reverse_postorder(){return new SliceView([0,2,1] as BasicBlock[]);}
}
export function capture(enabled:boolean){
    const body=new Input(),cx=new Context(enabled);
    log="";
    RequiredConstsVisitor.compute_required_consts(cx as Context&TyCtxt<L>,body);
    return body.items;
}
export {first,second,aliasTy};
export function compute(enabled:boolean){
    const result=capture(enabled);
    for(const item of result){if(!("span" in item))throw Error("missing span");const s=item.span;if(!("lo" in s))throw Error("missing offset");log+=":"+s.lo;}
    return log;
}
if(import.meta.main)console.log(compute(true),compute(false));

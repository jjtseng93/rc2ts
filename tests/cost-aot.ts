import {CostChecker,is_call_like} from "../output/rustc_mir_transform/src/cost_checker";
import {Val,RuntimeChecks,type Ty,type TypingEnv,type TyCtxt,type Instance} from "../output/rustc_mir_transform/src/cost_checker.api";
import {type Place,type Body,type Operand,type TerminatorKind,type Local,type Statement,SourceInfo,Location,RETURN_PLACE} from "../output/rustc_middle/src/mir/mod.cost";
import type {Interner} from "../output/rustc_type_ir/src/fold.rigidInputs";
import type {DefId} from "../output/rustc_span/src/def_id.types";
import type {GenericArgs} from "../output/rustc_middle/src/ty/generic_args.types";
import {WithRetag} from "../output/rustc_middle/src/mir/syntax.WithRetag.enum";
import {CallSource} from "../output/rustc_middle/src/mir/syntax.CallSource.enum";
import {OwnedVec} from "../src/collections";
import {span,ty} from "./mir-handles";

const source_info=SourceInfo.outermost(span),target=Location.START.block,env={} as TypingEnv<unknown>;
const def={} as DefId,args={} as GenericArgs<unknown>;
class Value implements Ty<unknown>{
    constructor(private drop:boolean){}
    needs_drop(){return this.drop;}
    kind(){return {tag:"Bool" as const};}
    has_non_rigid_aliases(){return false;}
    has_rigid_aliases(){return false;}
    has_type_flags(){return false;}
    has_opaque_types(){return false;}
    fold_with(){return this;}
    super_fold_with(){return this;}
}
const needs=new Value(true),skip=new Value(false);
class Session{
    opts={unstable_opts:{inline_mir_preserve_debug:null as boolean|null}};
    calls=0;
    ub_checks(){this.calls++;return false;}
    overflow_checks(){this.calls++;return false;}
}
class Context implements TyCtxt<unknown>{
    declare Ty:Interner["Ty"];
    declare Const:Interner["Const"];
    declare Clauses:Interner["Clauses"];
    declare types:Interner["types"];
    mk_ct_from_kind():never{throw Error("unexpected const");}
    sess=new Session();
    intrinsic(id:DefId){return id===def?def:null;}
}
class FnInstance implements Instance<unknown>{
    count=0;
    instantiate_mir(cx:Interner,bound:{value:Interner["Ty"]}){
        if(bound.value!==needs||cx!==tcx)throw Error("instantiation");
        this.count++;
        return skip;
    }
}
const tcx=new Context(),instance=new FnInstance();
class Root implements Place<unknown>{
    local=RETURN_PLACE;
    projection=[];
    ty(){return {ty:needs};}
}
const place=new Root();
function const_fn_def(this:Operand<unknown>):[DefId,GenericArgs<unknown>]|null{return this.tag==="Constant"?[def,args]:null;}
const ub:Operand<unknown>={tag:"RuntimeChecks",payload:RuntimeChecks.UbChecks,const_fn_def};
const value:Operand<unknown>={tag:"Copy",payload:place,const_fn_def};
class ConstantData { span=span;user_ty=null;const_=new Val([{tag:"ZeroSized"},ty]); }
class Constant {
    tag="Constant" as const;
    payload=new ConstantData();
    const_fn_def=const_fn_def;
}
const constant:Operand<unknown>=new Constant();
const unwind={tag:"Cleanup"} as const;
const call:TerminatorKind<unknown>={tag:"Call",func:constant,unwind,destination:place,fn_span:span,target,args:[],call_source:CallSource.Normal};
const drop:TerminatorKind<unknown>={tag:"Drop",unwind,place,target,replace:false,drop:null};
const statements:Statement<unknown>[]=[
    {source_info,debuginfos:[],kind:{kind:"Assign",Assign:{lhs:place,rvalue:{kind:"Use",Use:[constant,WithRetag.No]}}}},
    {source_info,debuginfos:[],kind:{kind:"Assign",Assign:{lhs:place,rvalue:{kind:"Use",Use:[value,WithRetag.No]}}}},
    {source_info,debuginfos:[],kind:{kind:"Intrinsic",Intrinsic:{tag:"Assume",payload:value}}},
];
const body:Body<unknown>={basic_blocks:[{statements,after_last_stmt_debuginfos:[],terminator:{source_info,kind:call}}],
    span,source_scopes:[],local_decls:[{source_info,ty,user_ty:null}],coroutine:null,user_type_annotations:[{span,inferred_ty:ty}],
    required_consts:null,var_debug_info:OwnedVec.new()};
const checker=CostChecker.new(tcx,env,null,body);
checker.visit_body(body);
const initial=checker.clone();
checker.add_function_level_costs();
if(initial.cost()!==65||initial.callee_body!==body)throw Error("shared body, independent score");
if(checker.cost()!==40)throw Error("call cost "+checker.cost());
checker.visit_terminator({source_info,kind:drop},Location.START);
if(checker.cost()!==115)throw Error("drop");
const optimized=CostChecker.new(tcx,env,instance,body);
optimized.visit_terminator({source_info,kind:drop},Location.START);
if(optimized.cost()!==0||instance.count!==1)throw Error("drop-free");
const targets={all_targets(){return [target,target,target,target];}};
checker.visit_terminator({source_info,kind:{tag:"SwitchInt",discr:ub,targets}},Location.START);
if(checker.cost()!==80)throw Error("constant bonus");
tcx.sess.opts.unstable_opts.inline_mir_preserve_debug=true;
checker.visit_terminator({source_info,kind:{tag:"SwitchInt",discr:ub,targets}},Location.START);
checker.visit_terminator({source_info,kind:{tag:"SwitchInt",discr:value,targets}},Location.START);
if(checker.cost()!==90||tcx.sess.calls!==2)throw Error("switch");
checker.visit_terminator({source_info,kind:{tag:"UnwindResume"}},Location.START);
if(checker.cost()!==135)throw Error("resume");
const invalid={source_info,kind:{tag:"CoroutineDrop" as const,debug(){return "CoroutineDrop";}}};
let trapped=0;
try{checker.visit_terminator(invalid,Location.START);}catch(e){if(String(e).includes("CoroutineDrop"))trapped++;}
try{is_call_like(invalid);}catch{trapped++;}
if(trapped!==2)throw Error("invalid");
tcx.sess.opts.unstable_opts.inline_mir_preserve_debug=null;
const msg={tag:"OverflowNeg" as const,data:value,is_optional_overflow_check(){return true;}};
checker.visit_terminator({source_info,kind:{tag:"Assert",cond:value,expected:true,msg,target,unwind}},Location.START);
if(checker.cost()!==190||Number(tcx.sess.calls)!==3)throw Error("overflow checks");
checker.visit_terminator({source_info,kind:{tag:"Call",func:value,unwind,destination:place,fn_span:span,target,args:[],call_source:CallSource.Normal}},Location.START);
checker.visit_terminator({source_info,kind:{tag:"TailCall",func:value,args:[],fn_span:span}},Location.START);
checker.visit_terminator({source_info,kind:{tag:"Unreachable"}},Location.START);
if(checker.cost()!==285)throw Error("function pointer");
optimized.visit_operand(ub,Location.START);
if(optimized.cost()!==0)throw Error("saturating");
console.log(checker.cost(),optimized.cost());

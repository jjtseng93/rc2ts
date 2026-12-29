import {BodyBuilder} from "../output/rustc_public_bridge/src/builder";
import {DefKind,ErrorHandled,Instance,CallKind,type ConstOperand,type DebugInfo,type Block,type Body,type TyCtxt,type TypingEnv} from "../output/rustc_public_bridge/src/builder.api";
import {type GenericArgs,type EarlyBinder,type DefId} from "../output/rustc_middle/src/ty/instance.bind";
import type {Unnormalized} from "../output/rustc_type_ir/src/unnormalized.constructors";
import type {Interner} from "../output/rustc_type_ir/src/fold.rigidInputs";
import type * as m from "../output/rustc_middle/src/mir/mod.walk";
import type {ConstValue,UnevaluatedConst} from "types/rustc_middle/mir";
import {OwnedVec} from "../src/collections";
import {span,ty} from "./mir-handles";
type T=unknown;
const source_info={span,scope:0 as m.SourceScope};
const unevaluated={} as UnevaluatedConst<T>;
const value={} as ConstValue;
const id:DefId={index:3 as DefId["index"],krate:0 as DefId["krate"],debug(){return "DefId(3)"}};
class Args implements GenericArgs<T>{
    constructor(readonly items:{value:T;debug():string}[],private escaping=false){}
    debug(){return "[]";}
    is_empty(){return this.items.length===0;}
    has_escaping_bound_vars(){return this.escaping;}
}
const args=new Args([]);
class Eval<K extends boolean,V,E>{constructor(readonly ok:K,readonly value:V,readonly error:E){}}
class Constant<K extends "Val"|"Unevaluated",V>{
    #data:[V,m.Ty<T>];
    get data(){return this.#data;}
    constructor(readonly tag:K,payload:V,readonly meta:m.Ty<T>,readonly error:ErrorHandled|null){this.#data=[payload,meta];}
    debug(){return "常數 🦀";}
    ty(){return this.meta;}

    eval(cx:TyCtxt<T>,env:TypingEnv<T>,loc:m.Span){
        if(loc!==span||cx!==tcx||env.typing_mode[0]!=="Codegen")throw Error("eval context");
        tcx.evals++;
        return this.error===null?new Eval(true,value,null):new Eval(false,null,{tag:this.error,span});
    }
}
function expression(error:ErrorHandled|null){return new Constant("Unevaluated",unevaluated,ty,error);}
type Expression=ReturnType<typeof expression>;
type Result=Constant<"Val",ConstValue>;
class Operand implements ConstOperand<T>{
    span=span;
    user_ty=null;
    constructor(private item:Expression|Result){}
    ty(){return this.item.ty();}
    get const_():Expression|Result{return this.item;}
    set const_(raw:m.Const<T>){
        if(!(this instanceof Operand))throw Error("unexpected operand");
        if(raw.tag!=="Val")throw Error("unexpected update");
        let [val,t]=raw.data;if(val!==value||t!==ty)throw Error("payload");
        this.item=new Constant("Val",val,t,null);
    }
    clone(){return new Operand(this.item);}
}
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
interface Frame extends Body<T>{
    constant:Operand;
    blocks:BasicBlocks<T>;
    cache:ReturnType<BasicBlocks<T>["cfg_cache"]>;
}
function frame(constant:Operand):Frame{
        const rows:Block<T>[]=[{statements:[],after_last_stmt_debuginfos:[],terminator:{source_info,kind:{tag:"Return"}}}];
        const graph=BasicBlocks.new<T>(rows as unknown as Parameters<typeof BasicBlocks.new<T>>[0]);

    const values=OwnedVec.new<Operand>();values.push(constant);
    return {
        span,coroutine:null,source_scopes:[],local_decls:[{source_info,ty,user_ty:null}],
        user_type_annotations:[{span,inferred_ty:ty}],var_debug_info:OwnedVec.new<DebugInfo<T>>(),
        required_consts:values,constant,basic_blocks:graph as unknown as Body<T>["basic_blocks"],blocks:graph,cache:graph.cfg_cache(),
        clone(){return frame(constant.clone());},
        has_rigid_aliases(){return false;},
        has_non_rigid_aliases(){return false;},
        has_type_flags(){return false;},
        has_opaque_types(){return false;},
        fold_with(){return this;},
    };
}
interface Context extends TyCtxt<T>{}
class Context{
    anonymous=false;
    evals=0;
    normalized=0;
    instantiated=0;
    last="";
    frame=frame(new Operand(expression(null)));
    instance_mir(kind:CallKind<T>){this.last=kind.tag;return this.frame;}
    def_kind(key:DefId){if(!args.is_empty())throw Error("short circuit");if(key!==id)throw Error("id");return this.anonymous?DefKind.AnonConst:DefKind.Fn;}
    instantiate_and_normalize_erasing_regions<V>(a:GenericArgs<T>,env:TypingEnv<T>,v:EarlyBinder<T,V>){
        if(env.typing_mode[0]!=="Codegen"||a!==args)throw Error("instantiate");
        this.instantiated++;return v.value;
    }
    normalize_erasing_regions<V>(env:TypingEnv<T>,v:Unnormalized<Interner,V>){
        if(env.typing_mode[0]!=="Codegen")throw Error("normalize");
        this.normalized++;return v.value;
    }
}
const tcx=new Context();
function run(kind:CallKind<T>){
    const builder=BodyBuilder.new<T>(tcx,new Instance<T>({def:kind,args}));
    if(builder.tcx()!==tcx)throw Error("context");
    const out=builder.build() as Frame;
    if(out===tcx.frame||out.constant===tcx.frame.constant)throw Error("clone");
    return out;
}
const item=new CallKind<T>("Intrinsic",id);
const f=run(item);
if(tcx.last!=="Item"||f.blocks.cfg_cache().value===f.cache.value||f.constant.const_.tag!=="Val"||tcx.frame.constant.const_.tag!=="Unevaluated")throw Error("evaluated MIR");
tcx.anonymous=true;
const anon=run(item);
if(anon.blocks.cfg_cache().value!==anon.cache.value)throw Error("expected anonymous");
args.items.push({value:ty,debug(){return "type";}});
if(run(item).constant.const_.tag!=="Val")throw Error("generic anonymous constant");
args.items.pop();
tcx.anonymous=false;
const shim=new CallKind<T>("Shim",{def_id(){return id;},has_polymorphic_mir_body(){return false;}});
tcx.frame=frame(new Operand(expression(ErrorHandled.Reported)));
if(run(shim).constant.const_.tag!=="Unevaluated")throw Error("reported");
tcx.frame=frame(new Operand(expression(ErrorHandled.TooGeneric)));
let failed=false;
try{run(item);}catch(e){failed=String(e).includes("常數 🦀");}
if(!failed||tcx.evals!==4||tcx.normalized!==1||tcx.instantiated!==3)throw Error("calls");
console.log("instance");

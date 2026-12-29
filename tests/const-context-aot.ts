import {ConstCx,rustc_allow_const_fn_unstable,is_fn_or_trait_safe_to_expose_on_stable} from "../output/rustc_const_eval/src/check_consts/mod";
import type {Qualif} from "../output/rustc_const_eval/src/check_consts/mod";
import {hir,RustcAllowConstFnUnstable,type DefId,type DiagCtxtHandle,type PolyFnSig,type Ty,type TyCtxt,type ConstQualifs,type AdtDef} from "../output/rustc_const_eval/src/check_consts/mod.api";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import type {Span} from "types/rustc_span";
import {ThinVec} from "../src/collections";
import {Input,Stability,report,Parsed} from "./live-drops-aot";

type Sig=PolyFnSig<unknown>;
type Dcx=DiagCtxtHandle<unknown>;
class Binding<T>{
    constructor(private readonly value:T,private readonly calls:string[]){}
    instantiate_identity(){this.calls.push("instantiate");return this;}
    skip_norm_wip(){this.calls.push("skip");return this.value;}
}
class TypeResult{
    constructor(private readonly context:Context){}
    instantiate_identity(){this.context.calls.push("instantiate");return this;}
    skip_norm_wip(){this.context.calls.push("skip");return this.context;}
}
export class Context implements TyCtxt<unknown>{
    readonly diagnostic={} as Dcx;
    readonly direct={} as Sig;
    readonly closure={} as Sig;
    readonly calls:string[]=[];
    readonly sess={opts:{unstable_opts:{force_unstable_if_unmarked:false}}};
    parent:DefId|null=null;
    stability:Stability|null=null;
    stable=false;
    trait=false;
    indirectly=false;
    isClosure=false;
    valid=true;
    contextKind:hir.ConstContext|null=hir.ConstContext.ConstFn;
    dcx(){return this.diagnostic;}
    features(){return this;}
    staged_api(){return this.stable;}
    hir_body_const_context(){return this.contextKind;}
    trait_of_assoc(id:DefId){return id===this.parent?null:this.parent;}
    is_const_trait(){return this.trait;}
    lookup_const_stability(){return this.stability;}
    intrinsic(){return this.indirectly?{const_stable_indirect:true}:null;}
    asyncness(){this.calls.push("asyncness");return this;}
    is_async(){return true;}
    is_closure_like(){return this.isClosure;}
    type_of(){
        this.calls.push("type_of");
        return new TypeResult(this);
    }
    kind(){return this.valid?{tag:"Closure",args:this} as const:{tag:"Bool"} as const;}
    as_closure(){this.calls.push("as_closure");return this;}
    sig(){return this.closure;}
    fn_sig(){
        this.calls.push("fn_sig");
        return new Binding(this.direct,this.calls);
    }
}
export class ClosurePolicy implements Qualif{
    readonly ANALYSIS_NAME="fixture_closure";
    readonly IS_CLEARED_ON_MOVE=true;
    readonly ALLOW_PROMOTED=false;
    in_qualifs(q:ConstQualifs){return q.needs_drop;}
    in_any_value_of_ty<tcx>(_cx:ConstCx<unknown,tcx>,ty:Ty<tcx>){return ty.kind().tag==="Closure";}
    is_structural_in_adt_value<tcx>(_cx:ConstCx<unknown,tcx>,adt:AdtDef<tcx>){return this.destructors.has(adt);}
    readonly destructors=new Set<AdtDef>();
}
export function fixture(){
    const tcx=new Context(),body=new Input(),local=body.source;
    const attr=AttributeKind.RustcAllowConstFnUnstable(ThinVec.collect(["feature","螃蟹🦀"]),{} as Span);
    local.attrs.push(new Parsed(RustcAllowConstFnUnstable,attr));
    return {tcx,body,local};
}
export function run(){
    const {tcx,body,local}=fixture();
    tcx.stable=true;
    const cx=ConstCx.new(tcx,body);
    const direct=cx.fn_sig()===tcx.direct;
    tcx.isClosure=true;
    const closure=cx.fn_sig()===tcx.closure;
    return [
        direct,closure,cx.dcx()===tcx.diagnostic,cx.const_kind()===hir.ConstContext.ConstFn,
        cx.enforce_recursive_const_stability(),is_fn_or_trait_safe_to_expose_on_stable(tcx,local),
        rustc_allow_const_fn_unstable(tcx,local,"螃蟹🦀"),tcx.calls.join(","),report(),
    ].join("/");
}
if(import.meta.main)console.log(run());

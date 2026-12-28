import {impl} from "../output/rustc_hir_typeck/src/autoderef";
import {PredicateObligations,PlaceOp,type InferOk,type Ty} from "../output/rustc_hir_typeck/src/autoderef.types";
import {AutoderefKind as K} from "../output/rustc_hir_analysis/src/autoderef.state";
import type {Kind} from "../output/rustc_hir_analysis/src/autoderef.inputs";
class Value {
    constructor(readonly k:Kind){}
    kind(){return this.k}
    output(){return this}
}
const start=new Value({tag:"Int"}),middle=new Value({tag:"Adt"}),end=new Value({tag:"Bool"}),ref=new Value({tag:"Ref",mutbl:1});
class Context {
    body_def_id={local_def_index:17};
    param_env={};
    deeply_resolve_ignoring_regions(t:Ty<unknown>){return t===end?start:t}
    try_overloaded_place_op(span:bigint,source:Ty<unknown>,rhs:Ty<unknown>|null,op:PlaceOp){
        if(rhs||op!==PlaceOp.Deref||span!==99n)throw Error("place op");
        const obligations=PredicateObligations.new();
        obligations.push(source);
        return {value:{sig:source===middle?ref:start},obligations}
    }
    register_infer_ok_obligations<T>(v:InferOk<unknown,T>){console.log(v.obligations.iter().length);return v.value}
}
const f=new impl(new Context()),state=f.autoderef(99n,end);
console.log(state.final_ty().kind().tag,f.adjust_steps(state).length);
state.state.steps.push(start,K.Builtin);state.state.steps.push(middle,K.Overloaded);state.state.steps.push(end,K.Overloaded);
state.state.cur_ty=end;
for(const step of f.adjust_steps(state)){
    const d=step.kind.deref;
    console.log(step.target.kind().tag,d.tag,d.tag===1?d.overloaded.span:0n);
}

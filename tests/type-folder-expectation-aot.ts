import {Expectation as E,try_structurally_resolve_and_adjust_for_branches as adjust,rvalue_hint,coercion_target_type,to_option} from "../output/rustc_hir_typeck/src/expectation";
import type {Kind,Ty,LocalDefId,DefId,Raw} from "../output/rustc_hir_typeck/src/expectation.types";
import type {ObligationCause} from "../output/rustc_middle/src/traits/mod.cause";
class Value {
  constructor(private readonly k:Kind){}
  kind(){return this.k}
  is_ty_var(){return this.k.tag==="Infer"}
  skip_normalization(){return this}
}
const item=new Value({tag:"Adt",adt_def:{did(){return {krate:8,index:1}}}}),infer=new Value({tag:"Infer"}),slice=new Value({tag:"Slice"});
class Context {
  body_def_id={local_def_index:577};
  get tcx(){return this}
  def_span(id:LocalDefId|DefId){return BigInt("krate" in id?id.krate:id.local_def_index)}
  struct_tail_raw(t:Ty<unknown>,cause:ObligationCause<unknown>,normalize:(raw:Raw<unknown>)=>Ty<unknown>,step:()=>void){
    if(cause.code.code!==null||cause.body_def_id!==this.body_def_id)throw Error("wrong cause");
    console.log(cause.span);
    if(t===item){step();return normalize(slice)}
    return t;
  }
  deeply_resolve_ignoring_regions_with_obligations(t:Ty<unknown>){return t}
  deeply_resolve_ignoring_regions(t:Ty<unknown>){return t===infer?item:t}
  next_ty_var(span:bigint){console.log("next",span);return infer}
}
const ctx=new Context();
console.log(rvalue_hint(ctx,item).kind,rvalue_hint(ctx,infer).kind);
console.log(adjust(E.ExpectHasType(infer),ctx).kind,to_option(E.ExpectCastableToType(infer),ctx)?.kind().tag);
console.log(coercion_target_type(E.ExpectHasType(infer),ctx,0n).kind().tag,coercion_target_type(E.NoExpectation,ctx,4n).kind().tag);

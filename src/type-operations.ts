import {bind,read,print} from "./choice-head";
import {distinct,type sections} from "./expansion-bridge";
import type {RecordIndex} from "./record-index";
import {registrations} from "./query-registrations";
import {need} from "./traversal-model";
import {sameImports} from "./use-groups";
import {typeOpInputs,type Operation} from "./type-op-inputs";

export function typeOperations(source:ReturnType<typeof sections>,get:()=>RecordIndex){
  const {items,imports,header,footer}=source;
  const [registration,...rest]=items;
  const reg=registrations(registration.body);
  if(!reg||!imports.includes("QueryNormalizeExt"))return;
  need(sameImports(imports,`use std::fmt;

use rustc_infer::infer::TyCtxtInferExt;
use rustc_infer::infer::canonical::{Canonical, CanonicalQueryInput, QueryResponse};
use rustc_middle::query::Providers;
use rustc_middle::traits::query::NoSolution;
use rustc_middle::ty::{Clause, FnSig, ParamEnvAnd, PolyFnSig, Ty, TyCtxt, TypeFoldable};
use rustc_span::DUMMY_SP;
use rustc_trait_selection::infer::InferCtxtBuilderExt;
use rustc_trait_selection::traits::query::normalize::QueryNormalizeExt;
use rustc_trait_selection::traits::query::type_op::ascribe_user_type::{
    AscribeUserType, type_op_ascribe_user_type_with_span,
};
use rustc_trait_selection::traits::query::type_op::normalize::Normalize;
use rustc_trait_selection::traits::query::type_op::prove_predicate::{
    ProvePredicate, type_op_prove_predicate_with_cause,
};
use rustc_trait_selection::traits::{Normalized, ObligationCause, ObligationCtxt};`),"type operation imports");
  const ops=new Map<string,Operation>(),helpers=new Set<string>();
  // Keep all four normalization keys on the same generic helper. Direct\n  // functions, method adapters and closure lifts have distinct FnOnce slots.
  const fns=rest.map(({body,docs,comments})=>{
    const helper=bind(body,`fn @fn<'@t,@V>(@ocx:&ObligationCtxt<'_,'@t>,@key:ParamEnvAnd<'@t,Normalize<'@t,@V>>,)
      ->Result<@V,NoSolution> where @V:fmt::Debug+TypeFoldable<TyCtxt<'@t>>,{
      let ParamEnvAnd{param_env,value:Normalize{value}}=@key;
      let Normalized{value,obligations}=@ocx.infcx.at(&ObligationCause::dummy(),param_env)
          .query_normalize(value.skip_normalization())?;
      @ocx.register_obligations(obligations);Ok(value)
    }`);
    if(helper){
      distinct([helper.t[0],helper.V[0],"TyCtxt","ObligationCtxt","Normalize","ParamEnvAnd","Result","NoSolution"]);
      distinct([helper.ocx[0],helper.key[0],"value","param_env","obligations","normalized","input","TypeError","ObligationCause","Ok"]);
      need(!helpers.has(helper.fn[0]),"duplicate normalization helper");
      helpers.add(helper.fn[0]);
      return [...docs,...comments,print(helper,`function @fn<@t,@V>(
    @ocx:ObligationCtxt<@t>,
    @key:ParamEnvAnd<@t,Normalize<@t,@V>>,
):Result<@V,NoSolution>{
    let {param_env,value:input}=@key;
    if(!("value" in input))throw TypeError("expected Normalize");
    let {value}=input;
    let normalized=@ocx.infcx.at(ObligationCause.dummy(),param_env)
        .query_normalize(value.skip_normalization());
    if(!normalized.ok)return normalized;
    let {obligations}=normalized.value;
    @ocx.register_obligations(obligations);
    return Ok(normalized.value.value)
}`)].join("\n");
    }
    const pre=`fn @name<'@t>(@cx:TyCtxt<'@t>,@goal:CanonicalQueryInput<'@t,ParamEnvAnd<'@t,`;
    const norm=bind(body,pre+`Normalize<'@t,@type<'@t>>>>,)
      ->Result<&'@t Canonical<'@t,QueryResponse<'@t,@type<'@t>>>,NoSolution>{
      @cx.infer_ctxt().enter_canonical_trait_query(&@goal,@helper)
    }`);
    const unit=`<'@t>>>,)->Result<&'@t Canonical<'@t,QueryResponse<'@t,()>>,NoSolution>{
      @cx.infer_ctxt().enter_canonical_trait_query(&@goal,|@ocx,@key|{`;
    const ascribe=!norm&&bind(body,pre+"AscribeUserType"+unit+
      "type_op_ascribe_user_type_with_span(@ocx,@key,DUMMY_SP)})}");
    const a=norm||ascribe||read(body,pre+"ProvePredicate"+unit+
      "type_op_prove_predicate_with_cause(@ocx,@key,ObligationCause::dummy());Ok(())})}");
    const op:Operation=norm?{kind:"Normalize",value:norm.type[0],helper:norm.helper[0]}:
      {kind:ascribe?"AscribeUserType":"ProvePredicate"};
    need(!ops.has(a.name[0]),"duplicate operation");
    ops.set(a.name[0],op);
    const names=[a.cx[0],a.goal[0],"FnOnce"];
    if(norm)distinct([...names,norm.helper[0]]);
    else distinct([...names,a.ocx[0],a.key[0],"type_op_ascribe_user_type_with_span","type_op_prove_predicate_with_cause","DUMMY_SP","ObligationCause","Ok"]);
    const input=norm?"Normalize<@t,@type<@t>>":op.kind+"<@t>";
    const output=norm?"@type<@t>":"[]";
    const call=norm?"FnOnce({direct:@helper})":ascribe?`FnOnce({method:(@ocx,@key)=>{
        return @ocx.type_op_ascribe_user_type_with_span(@ocx,@key,DUMMY_SP)
    }})`:`FnOnce({lift:(@ocx,@key)=>{
        type_op_prove_predicate_with_cause(@ocx,@key,ObligationCause.dummy());
        return Ok<[]>([])
    }})`;
    return [...docs,...comments,print(a,`function @name<@t>(
    @cx:TyCtxt<@t>,
    @goal:CanonicalQueryInput<@t,ParamEnvAnd<@t,${input}>>,
):Result<Canonical<@t,QueryResponse<@t,${output}>>,NoSolution>{
    return @cx.infer_ctxt().enter_canonical_trait_query(@goal,${call})
}`)].join("\n");
  });
  distinct([reg.fn,...helpers,...ops.keys(),"TypeError","FnOnce","Ok","DUMMY_SP","ObligationCause","type_op_prove_predicate_with_cause"]);
  need(ops.size===reg.fields.length&&reg.fields.every(k=>ops.has(k)),"unregistered type query");
  need(helpers.size&&[...ops.values()].every(op=>op.kind!=="Normalize"||helpers.has(op.helper)),"normalization helper");
  const p=typeOpInputs(get(),ops);
  return [...header,`import {TyCtxtInferExt} from "${p.build}";
import {Canonical,CanonicalQueryInput,QueryResponse} from "${p.can}";
import {Providers} from "${p.providers}";
import {NoSolution} from "${p.noSolution}";
import {Clause,FnSig,ParamEnvAnd,PolyFnSig,Ty,TyCtxt} from "${p.context}";
import {DUMMY_SP} from "rustc_middle/traits/@cause.inputs";
import {InferCtxtBuilderExt} from "${p.ext}";
import {QueryNormalizeExt,AscribeUserType,Normalized,ObligationCtxt} from "${p.context}";
import {Normalize} from "${p.norm}";
import {ProvePredicate,type_op_prove_predicate_with_cause} from "${p.proof}";
import {ObligationCause} from "${p.cause}";
import {FnOnce} from "@rc2ts/collections";
import {Ok,Result} from "@rc2ts/compat";`,"",
    ...registration.docs,...registration.comments,reg.emit("tcx"),"",fns.join("\n\n"),...footer,""].join("\n");
}

import {aliasQueries} from "./alias-queries";
import {typeOperations} from "./type-operations";
import {dropQueries} from "./drop-query-providers";
import {bind,read,print} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {impliedInputs} from "./implied-inputs";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {sameImports} from "./use-groups";

export function traitQueryProviders(tokens:Row,get:()=>RecordIndex,debug:boolean){
  const source=sections(tokens);
  const {header,imports,items,footer}=source;
  if(items.length&&imports.includes("QueryNormalizeExt"))return typeOperations(source,get);
  if(items.length&&imports.includes("CanonicalAliasGoal"))return aliasQueries(tokens,source,get,debug);
  if(items.length===4)return dropQueries(tokens,source,get);
  if(items.length!==2)return;
  const [registration,query]=items;
  const key=bind(registration.body,"pub(crate) fn @provide(@p:&mut Providers){*@p=Providers{@field,..*@p};}");
  if(!key)return;
  const a=read(query.body,`fn @field<'@tcx>(
    @tcx:TyCtxt<'@tcx>,
    (@goal,@disable):(CanonicalImpliedOutlivesBoundsGoal<'@tcx>,bool),
  )->Result<&'@tcx Canonical<'@tcx,canonical::QueryResponse<'@tcx,Vec<OutlivesBound<'@tcx>>>>,NoSolution,>{
    @tcx.infer_ctxt().enter_canonical_trait_query(&@goal,|@ocx,@key|{
        let ParamEnvAnd{param_env,value:ImpliedOutlivesBounds{ty}}=@key;
        query_compute_implied_outlives_bounds(@ocx,param_env,ty,@disable)
    })
  }`,key);
  need(sameImports(imports,`use rustc_infer::infer::TyCtxtInferExt;
use rustc_infer::infer::canonical::{self, Canonical};
use rustc_infer::traits::query::OutlivesBound;
use rustc_infer::traits::query::type_op::ImpliedOutlivesBounds;
use rustc_middle::query::Providers;
use rustc_middle::ty::{ParamEnvAnd, TyCtxt};
use rustc_trait_selection::infer::InferCtxtBuilderExt;
use rustc_trait_selection::traits::implied_outlives_bounds::query_compute_implied_outlives_bounds;
use rustc_trait_selection::traits::query::{CanonicalImpliedOutlivesBoundsGoal, NoSolution};`),"canonical trait provider imports");
  distinct([a.p[0],a.provide[0],a.field[0]]);
  distinct([a.tcx[0],a.goal[0],a.disable[0],a.ocx[0],a.key[0],"ty","param_env","query_compute_implied_outlives_bounds"]);
  const p=impliedInputs(get(),a.field[0]);
  return [...header,`import {TyCtxtInferExt} from "${p.build}";
import {canonical,Canonical} from "${p.can}";
import {OutlivesBound} from "${p.bounds}";
import {ImpliedOutlivesBounds} from "${p.item}";
import {Providers,Key} from "${p.providers}";
import {ParamEnvAnd,TyCtxt} from "${p.context}";
import {InferCtxtBuilderExt} from "${p.ext}";
import {query_compute_implied_outlives_bounds} from "${p.body}";
import {CanonicalImpliedOutlivesBoundsGoal,NoSolution} from "${p.goal}";
import {Vec,bool,Result} from "@rc2ts/compat";`,"",
    ...registration.docs,...registration.comments,print(a,`export function @provide<@tcx>(@p:Providers<@tcx>){
    @p.@field=@field;
}`),"",
    ...query.docs,...query.comments,print(a,`function @field<@tcx>(
    @tcx:TyCtxt<@tcx>,
    {canonical:@goal,disable_implied_bounds_hack${a.disable[0]==="disable_implied_bounds_hack"?"":":"+a.disable[0]}}:Key<CanonicalImpliedOutlivesBoundsGoal<@tcx>,bool>,
):Result<
    Canonical<@tcx,canonical.QueryResponse<@tcx,Vec<OutlivesBound<@tcx>>>>,
    NoSolution
>{
    return @tcx.infer_ctxt().enter_canonical_trait_query(@goal,(@ocx,@key)=>{
        let {param_env,value:{ty}}:ParamEnvAnd<@tcx,ImpliedOutlivesBounds<@tcx>>=@key;
        return query_compute_implied_outlives_bounds(@ocx,param_env,ty,@disable)
    })
}`),...footer,""].join("\n");
}

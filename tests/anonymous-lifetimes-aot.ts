import {try_report_anon_anon_conflict as report,suggest_adding_lifetime_params as suggest} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/different_lifetimes";
import {RegionResolutionError,SubregionOrigin,type AddLifetimeParamsSuggestion,type Diag} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/different_lifetimes.api";
import {try_report_named_anon_conflict as named} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/named_anon_conflict";
import {Reporter,anon,other,early,ident,guaranteed} from "./lifetime-conflict-aot";
import {traceEvents} from "./trace-events";
import {key} from "./region-params-aot";

export class Receiver implements Diag<never>{
    value:AddLifetimeParamsSuggestion<never>|null=null;
    subdiagnostic(s:AddLifetimeParamsSuggestion<never>){this.value=s;return this}
}
if(import.meta.main){
    const {events,off}=traceEvents();
    const ctx=new Reporter();
    ctx.sup=anon;ctx.sub=other;
    ctx.error={kind:RegionResolutionError.ConcreteFailure,origin:{kind:SubregionOrigin.ReferenceOutlivesReferent}};
    if(report(ctx))throw Error("outlives");
    ctx.error=null;
    if(named(ctx))throw Error("anonymous");
    if(report(ctx)!==guaranteed)throw Error("return");
    const err=ctx.sess.report;
    if(!err||err.labels.tag!=="InRet"||err.labels.label_var1!==ident||!err.suggestion.add_note)throw Error("in return");
    console.log(err.code,err.labels.tag,err.suggestion.add_note);
    ctx.result.tag={tag:"Bool"};
    if(report(ctx)!==guaranteed)throw Error("normal");
    const normal=ctx.sess.report;
    if(!normal||normal.labels.tag!=="Normal"||normal.labels.hir_equal||normal.labels.sup!==ident)throw Error("parameters");
    const replacement=new Receiver();
    const {ty_sup,ty_sub}=normal.suggestion;
    suggest(ctx,replacement,key,other,ty_sup,ty_sub);
    const value=replacement.value;
    if(!value||value.ty_sup!==ty_sup||value.ty_sub!==ty_sub||value.tcx!==ctx||value.add_note)throw Error("suggestion");
    console.log(normal.code,normal.labels.tag,normal.labels.hir_equal,value.add_note);
    ctx.sub=early;
    if(!named(ctx))throw Error("named");
    off();
    console.log("衝突🦀",ctx.sess.count,events.length);
}

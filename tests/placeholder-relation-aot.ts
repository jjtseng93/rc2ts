import {try_report_placeholder_relation as report} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/placeholder_relation";
import {ty,type Span,type Region,type NiceRegionError,RePlaceholder,type DefId,type DefIndex,type CrateNum,RegionResolutionError,SubregionOrigin,RegionKind} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/placeholder_relation.api";
import {type Diagnostic} from "../output/rustc_trait_selection/src/diagnostics.variant_derive";
import {Location} from "../src/host-api";
import type {DiagCtxtHandle,Level} from "../output/rustc_errors/src/diagnostic.state_api";
const primary={} as Span,a={} as Span,b={} as Span,dcx={} as DiagCtxtHandle<unknown>,level={} as Level;
const at=Location.caller("🦀.rs",3,4);
class Context{
  def_span(id:DefId){return id.index===0?a:b}
  item_name(id:DefId){return id.index===0?"'甲":"'乙"}
  dcx(){return this}
  create_err(diag:Diagnostic){return diag.into_diag(dcx,level,at)}
}
import {newtype_index} from "../src/collections";
const index=newtype_index<DefIndex>(0xffff_ff00),krate=newtype_index<CrateNum>(0xffff_ff00).ZERO;
const tcx=new Context;
const sub:Region=[{kind:RePlaceholder,bound:{kind:{tag:ty.BoundRegionKind.Named,def_id:{krate,index:index.ZERO}}}}];
const sup:Region=[{kind:RePlaceholder,bound:{kind:{tag:ty.BoundRegionKind.Named,def_id:{krate,index:index.new(1)}}}}];
const anon:Region=[{kind:RePlaceholder,bound:{kind:{tag:ty.BoundRegionKind.Anon,def_id:null}}}];
function test(sub:Region,sup:Region){
 const self:NiceRegionError<unknown>={error:{kind:RegionResolutionError.ConcreteFailure,origin:{kind:SubregionOrigin.RelateRegionParamBound,span:primary},sub,sup},tcx(){return tcx}};
 const diag=report(self);
 console.log(diag?.diag?.children.length);
}
test(sub,sup);test(sub,anon);test([ {kind:RegionKind.ReStatic,bound:null} ],sup);

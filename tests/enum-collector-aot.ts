import {impl} from "../output/rustc_attr_ir/src/encode_cross_crate";
import {ThinVec} from "../src/collections";
import {SyntheticAttrState} from "../output/rustc_attr_parsing/src/synthetic";
import {CfgEntry} from "../output/rustc_ast/src/attr/data_structures";
import {ThinVec as Entries} from "../output/rustc_ast/src/attr/data_structures.api";
import type {Attribute,Span} from "../output/rustc_attr_parsing/src/@synthetic";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind.variants";

// Lower a real cloned tree. A nested span in the source must be unchanged.
function span(lo:number):Span{return {lo,hi:lo+1};}
const child=CfgEntry.Bool(true,span(12));
const item=CfgEntry.All(Entries.collect([child]),span(5));
const state=new SyntheticAttrState();
function lower(t:Span){return {lo:t.lo+1,hi:t.hi+1};}
state.accept_synthetic_attr(span(2),lower,{tag:"CfgAttrTrace",data:item});
state.accept_synthetic_attr(span(1),lower,{tag:"CfgTrace",data:item});
state.accept_synthetic_attr(span(3),lower,{tag:"TestEntrypoint",data:undefined});
state.accept_synthetic_attr(span(4),lower,{tag:"CfgTrace",data:item});
const attributes:Attribute[]=[];
new SyntheticAttrState().finalize_synthetic_attrs(attributes);
console.log(attributes.length);
state.finalize_synthetic_attrs(attributes);
for(const row of attributes){
  const t=row.payload;
  console.log(impl(t).encode_cross_crate());
  if(typeof t==="number"){
    console.log(row.tag,t===AttributeKind.RustcTestEntrypointMarker);
  }else console.log(row.tag,t.tag);
}
const trace=attributes[0].payload;
if(typeof trace==="number"||!("tag" in trace)||trace.tag!==5||!(trace.v0 instanceof ThinVec))throw Error("first trace");
const copy=trace.v0.iter()[0][0];
if(copy.data.tag!=="All")throw Error("expected a group");
const nested=copy.data.All.as_slice()[0];
if(nested===child||copy===item||copy.span().hi!==7||nested.span().hi!==14)throw Error("clone must own its entries");
console.log(item.span().lo,copy.span().lo,nested.span().lo,child.span().lo);
for(const pair of trace.v0.iter())console.log(pair[1].lo);

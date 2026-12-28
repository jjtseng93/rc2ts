import {impl} from "../output/rustc_attr_ir/src/encode_cross_crate";
import {ThinVec} from "../src/collections";
import {SyntheticAttrState} from "../output/rustc_attr_parsing/src/synthetic";
import type {Attribute,CfgEntry,Span} from "../output/rustc_attr_parsing/src/@synthetic";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind.variants";

// A caller-supplied tree of All and Bool entries. Each clone owns its
// children, while the input Span itself is Copy.
class Entry{
  children:Entry[]=[];
  constructor(public span:Span){}
  clone():Entry{
    const copy=new Entry(this.span);
    for(const child of this.children)copy.children.push(child.clone());
    return copy;
  }
  lower_spans(f:(s:Span)=>Span){
    this.span=f(this.span);
    for(const child of this.children)child.lower_spans(f);
  }
}
function span(value:number){return value as unknown as Span;}
const e=new Entry(span(5)),item=e as unknown as CfgEntry;
e.children.push(new Entry(span(12)));
const state=new SyntheticAttrState();
function lower(t:Span){return span((t as unknown as number)+1);}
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
const copy=trace.v0.iter()[0][0] as unknown as Entry;
console.log(e.span,copy.span,copy.children[0].span,e.children[0].span);
for(const pair of trace.v0.iter())console.log(pair[1]);

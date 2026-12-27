import {IndexListMap,IndexSet,IndexMap} from "../src/collections";
import type {LocalDefId,Span} from "../output/rustc_middle/src/middle/@dead_code";
import {DeadCodeLivenessSnapshot,DeadCodeLivenessSummary} from "../output/rustc_middle/src/middle/dead_code";

function id(n:number):LocalDefId{return {local_def_index:n};}
function index(x:LocalDefId){return x.local_def_index;}
function empty(){
  const snapshot=new DeadCodeLivenessSnapshot();
  snapshot.live=new IndexSet<LocalDefId>(index);
  snapshot.sites_by_defid=new IndexListMap<LocalDefId>(index,key=>id(index(key)));
  snapshot.sites=new IndexMap<LocalDefId,Span>(index);
  return snapshot;
}
const report=new DeadCodeLivenessSummary();
report.pre_deferred_seeding=empty();
report.final_result=empty();
const s=report.final_result;
const stored=id(0);
if(!s.live.insert(stored)||s.live.insert(id(0))||!s.is_live(id(0))||report.pre_deferred_seeding.is_live(id(0)))throw Error("membership");
s.sites_by_defid.insert(stored,[id(3),stored,id(3)]);
s.sites_by_defid.insert(id(1),[]);
const left=s.trivial_usage_sites(id(0));
const right=s.trivial_usage_sites(id(0));
if(left.next()?.local_def_index!==3||right.next()?.local_def_index!==3)throw Error("iterator");
const value=left.next()!;
if(value===stored||value.local_def_index!==0)throw Error("expected a copied key");
if(left.next()?.local_def_index!==3||left.next()!==null||
   s.trivial_usage_sites(id(1)).next()!==null||s.trivial_usage_sites(id(2)).next()!==null)throw Error("order or missing element");
const span={lo:3,hi:7} as unknown as Span;
s.sites.insert(id(3),span);
if(s.trivial_usage_site_span_by_id(id(3))!==span)throw Error("span");
let failed=false;
try{s.trivial_usage_site_span_by_id(id(4));}catch{failed=true;}
if(!failed)throw Error("missing span should panic");
console.log("ok 🦀");

import * as t from "../output/rustc_middle/src/dep_graph/serialized/tests";
import {DepKind,DepNode,Fingerprint,impl,SerializedDepNodeIndex as I} from "../output/rustc_middle/src/dep_graph/serialized.api";
import {SerializedDepGraph,LazyKindIndex,node_to_index_opt} from "../output/rustc_middle/src/dep_graph/serialized.index";

export class Profile {
  started=0;
  dropped=0;
  generic_activity(label:string){
    if(label!=="incr_comp_load_dep_graph_reverse_index")throw Error(label);
    this.started++;
    return this;
  }
  drop(){this.dropped++}
}
export function item(a:bigint,b:bigint){
  return new DepNode(DepKind.CompileCodegenUnit,impl.FromFingerprint_forPackedFingerprint(Fingerprint.new(a,b)));
}
export function build(profile:Profile){
  const g=new SerializedDepGraph();
  g.profiler=profile;
  g.nodes=[item(5n,6n),item(6n,5n)];
  g.live_node_count=2;
  g.reverse_index.nodes_by_kind=[null,I.from_u32(1),I.from_u32(0)];
  g.reverse_index.kinds=Array.from({length:DepKind.NUM_VARIANTS},LazyKindIndex.default);
  const k=g.reverse_index.kinds[DepKind.CompileCodegenUnit];
  k.start=1;
  k.len=2;
  return g;
}
if(import.meta.main){
  t.reverse_index_distinguishes_hash_collisions();
  t.reverse_index_side_effect_duplicates_use_the_last_index();
  t.reverse_index_rejects_other_duplicate_nodes();
  const p=new Profile(),g=build(p);
  console.log(node_to_index_opt(g,item(6n,5n)),node_to_index_opt(g,item(5n,6n)),p.started,p.dropped);
}

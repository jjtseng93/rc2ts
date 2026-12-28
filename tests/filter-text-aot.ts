import {EdgeFilter,DepNodeFilter} from "../output/rustc_middle/src/dep_graph/debug";
import {str,type DepNode,type DepNodeIndex} from "../output/rustc_middle/src/dep_graph/debug.imports";
class Node implements DepNode{
  readonly key_fingerprint=[1n,2n] as const;
  calls=0;
  constructor(readonly kind:number,private name:string){}
  debug(){this.calls++;return this.name;}
}
const first=new Node(0,"項目🌻"),second=new Node(1,"B() 🦀");
const pair=EdgeFilter.new(new str("項目 & 🌻 -> B & 🦀"));
if(!pair.ok)throw Error(pair.error.message);
const filter=pair.value;
if(!filter.test(first,second)||filter.test(second,first)||first.calls!==1||second.calls!==2)throw Error("predicate");
if(!DepNodeFilter.new(new str("\u0085\t\u3000")).accepts_all()||DepNodeFilter.new(new str("\uFEFF")).accepts_all())throw Error("trim");
const empty=EdgeFilter.new(new str("->"));
if(!empty.ok||!empty.value.test(first,second))throw Error("empty");
const err=EdgeFilter.new(new str("->🪀->"));
if(err.ok)throw Error("split");
console.log(err.error.message);
{
  using map=filter.index_to_node.lock();
  const key=8 as DepNodeIndex;
  if(map.insert(key,first)!==null||map.get(key)!==first||map.insert(key,second)!==first||map.len()!==1)throw Error("map");
}

import {WithDepNodeCache,WithDepNode,impl} from "../output/rustc_middle/src/traits/cache";

class Data {
  constructor(public value:string){}
  clone(){return new Data(this.value);}
}
class Graph {
  reads=0;
  read_index(node:number){this.reads+=node;}
}
const dep_graph=new Graph();
const tcx={dep_graph};
const data=WithDepNodeCache.default<string,Data>(),a=impl(data);
console.log(a.get("q",tcx)===null,dep_graph.reads);
a.insert("q",3,new Data("🦀"));
const b=impl(WithDepNodeCache.clone(data));
a.get("q",tcx)!.value="changed";
console.log(a.get("q",tcx)!.value,dep_graph.reads);
a.insert("q",5,new Data("other"));
console.log(a.get("q",tcx)!.value,b.get("q",tcx)!.value,dep_graph.reads);
const tracked=WithDepNode.new(8,new Data("ok"));
console.log(tracked.get(tcx).value,dep_graph.reads);

import {GlobalCache} from "../output/rustc_type_ir/src/search_graph/global_cache";
import {CycleHeads,AvailableDepth} from "../output/rustc_type_ir/src/search_graph/mod.cache";
import {HashMap} from "../src/linked";

class Context {
  declare Input:number;
  declare Result:string;
  declare DepNodeIndex:number;
  declare Tracked:WithDepNode<Data>;
  mk_tracked(value:string,node:number){return WithDepNode.new(node,new Data(value));}
  get_tracked(t:WithDepNode<Data>){return t.get(tcx).value;}
  assert_evaluation_is_concurrent(){throw Error("unexpected duplicate");}
}
const cache=GlobalCache.new<Context>(),cx=new Context();
cache.insert(cx,4,{encountered_overflow:false,required_depth:2,heads:new CycleHeads(),result:"完成",
  nested_goals:{nested_goals:HashMap.default<number,number>()}},7);
console.log(cache.get(cx,4,new AvailableDepth(2),()=>true)!.result,dep_graph.reads);

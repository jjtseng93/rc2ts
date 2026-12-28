import {HashMap} from "../src/linked";
import {GlobalCache} from "../output/rustc_type_ir/src/search_graph/global_cache";
import {AvailableDepth,RequiredDepth,type EvaluationResult,type NestedGoals} from "../output/rustc_type_ir/src/search_graph/global_cache.inputs";
import {CycleHeads} from "../output/rustc_type_ir/src/search_graph/mod.cache";

class Context {
 declare Input:number;
 declare Result:string;
 declare DepNodeIndex:number;
 declare Tracked:{value:string;node:number};
 reads=0;
 races=0;
 mk_tracked(value:string,node:number){return {value,node};}
 get_tracked(t:{value:string;node:number}){this.reads+=t.node;return t.value;}
 assert_evaluation_is_concurrent(){this.races++;}
}
const cx=new Context(),cache=GlobalCache.new<Context>(),heads=new CycleHeads();
const a:NestedGoals<Context>={nested_goals:HashMap.default<number,number>()};
const b:NestedGoals<Context>={nested_goals:HashMap.default<number,number>()};
a.nested_goals.insert(1,2);
function put(result:string,nested_goals:NestedGoals<Context>,depth:number,encountered_overflow:boolean){
 const input:EvaluationResult<Context>={encountered_overflow,required_depth:RequiredDepth(depth),heads,nested_goals,result};
 cache.insert(cx,23,input,encountered_overflow?2:1);
}
let checks=0;
function read(depth:number,allow=true){
 const r=cache.get(cx,23,new AvailableDepth(depth),g=>{checks++;return allow||g.nested_goals.get(1)===null;});
 console.log(r?.result??"none",r?.required_depth??-1,r?.encountered_overflow??false,cx.reads,cx.races,checks);
}
read(4);
put("ok🦀",a,4,false);
put("overflow",b,3,true);
put("other",b,4,true);
read(2);read(3);read(4);read(4,false);read(6,false);
put("ok🦀",a,4,false);
put("overflow",b,3,true);
read(7);
heads.heads.set(0,{paths_to_head:1,usages:{inductive:0,unknown:0,coinductive:1,forced_ambiguity:0}});
let rejected=false;
try{put("changed",b,3,true);}catch{rejected=true;}
console.log(rejected);

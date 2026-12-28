import {HashMap} from "../src/linked";
import {GlobalCache} from "../output/rustc_type_ir/src/search_graph/global_cache";
import {AvailableDepth} from "../output/rustc_type_ir/src/search_graph/global_cache.inputs";
import {CycleHeads} from "../output/rustc_type_ir/src/search_graph/mod.cache";
import {Stack,StackDepth,required_depth,type StackEntry} from "../output/rustc_type_ir/src/search_graph/stack";
import {PathKind} from "../output/rustc_type_ir/src/search_graph/stack.inputs";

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
const stack=Stack.default<Context>();
function makeGoal(input:number,step_kind_from_parent:PathKind):StackEntry<Context>{
  return {input,step_kind_from_parent,available_depth:new AvailableDepth(9),
    min_reached_available_depth:new AvailableDepth(7),provisional_result:null,heads,
    encountered_overflow:false,usages:null,candidate_usages:null,
    nested_goals:{nested_goals:HashMap.default<number,number>()}};
}
console.log(stack.is_empty(),stack.last()===null,stack.last_mut_with_index()===null,stack.next_index());
const first=stack.push(makeGoal(4,PathKind.Unknown));
console.log(stack.find(4),stack.find(3)===null,stack.len(),stack.index(first).input);
stack.push(makeGoal(6,PathKind.Inductive));
stack.push(makeGoal(2,PathKind.Coinductive));
stack.last_mut()!.provisional_result="目標🦀";
const {_0:idx,_1:top}=stack.last_mut_with_index()!;
top.min_reached_available_depth=new AvailableDepth(4);
console.log(idx,stack.find(2),stack.last()!.provisional_result,required_depth(top));
for(const goal of stack.iter())console.log(goal.input);
for(const path of stack.cycle_step_kinds(StackDepth.new(0)))console.log(Number(path));
const item=stack.pop();
cache.insert(cx,item.input,{result:item.provisional_result!,heads:item.heads,encountered_overflow:item.encountered_overflow,
  required_depth:required_depth(item),nested_goals:item.nested_goals},9);
console.log(cache.get(cx,2,new AvailableDepth(5),()=>true)!.result,cx.reads,stack.len());
let duplicate=false;
try{stack.push(makeGoal(4,PathKind.Inductive));}catch{duplicate=true;}
console.log(duplicate,stack.len());

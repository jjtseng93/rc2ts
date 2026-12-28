import {test,expect} from "bun:test";
import {genericFragments} from "../src/generic-fragment";
import {Ty,Generics,GenericParamDef,PathSegment} from "../src/generic-types";
import {TypeRelation} from "../src/relation";
import {Impl,EvalCtxt} from "../src/solver";
import {check_generic_arg_count} from "../output/rustc_hir_analysis/src/hir_ty_lowering/generics.partial";
import {collect_items_root} from "../output/rustc_monomorphize/src/collector.partial";
import {SharedState,Limit} from "../src/mono";
import "./generic-aot";

test("Phase 5 projections match current upstream and committed outputs",async()=>{
  for(const f of await genericFragments())expect(await Bun.file(f.target).text()).toBe(f.ts);
});
const i=new Ty("i32"),t=new Ty("T"),wrap=(v:Ty)=>new Ty("Wrap",[v]);
test("type variables merge, reject cycles and enforce array lengths",()=>{
  const rel=new TypeRelation(),x=rel.variable("X"),y=rel.variable("Y");
  rel.relate(x,y);
  expect(()=>rel.relate(y,wrap(x))).toThrow("cyclic");
  rel.relate(wrap(x),wrap(i));
  expect(rel.resolve(y)).toEqual(i);
  const array=(n:number)=>new Ty("[]",[x,new Ty(String(n))]);
  expect(()=>rel.relate(array(2),array(3))).toThrow("E0308");
});
test("generic count respects inference and defaults",()=>{
  const ps=new Generics([new GenericParamDef("T"),new GenericParamDef("N",true,[],new Ty("4"))],t);
  check_generic_arg_count(new PathSegment(0,true),ps);
  check_generic_arg_count(new PathSegment(1,false),ps);
  for(const n of [0,3])expect(()=>check_generic_arg_count(new PathSegment(n,false),ps)).toThrow("E0107");
});
test("generic impl requires nested bound and unique selection",()=>{
  const cx=new EvalCtxt(),impls=cx.tcx.impls;
  impls.push(new Impl(0,"Outer",wrap(t),new Generics([new GenericParamDef("T",false,[new Ty("Inner")])],t)));
  expect(()=>cx.select(wrap(i),"Outer","f")).toThrow("E0277");
  impls.push(new Impl(1,"Inner",i,new Generics([],i)));
  expect(cx.select(wrap(i),"Outer","f").env.get("T")).toEqual(i);
  impls.push(new Impl(2,"Inner",i,new Generics([],i)));
  expect(()=>cx.select(i,"Inner","f")).toThrow("E0283");
});
test("collector deduplicates recursion and detects expanding instances",()=>{
  const cx={def_id:()=>"f",def_path_str:(s:string)=>s,items_of_instance:(s:string)=>[{node:s+"x",span:s}]};
  expect(()=>collect_items_root(cx,{node:"f",span:"f"},new SharedState(),new Limit(3))).toThrow("recursion limit");
});
test("collector accepts the configured depth and only rejects a deeper call",()=>{
  const root={node:"f",span:"root"},limit=new Limit(1);
  const cx={
    def_id:()=>"f",def_path_str:(id:string)=>id,
    items_of_instance:(node:string)=>node==="f"?[{node:"f<i32>",span:"boundary"}]:[]
  };
  const state=new SharedState();
  collect_items_root(cx,root,state,limit);
  expect(state.usage_map.size).toBe(2);
  expect(()=>collect_items_root(cx,root,new SharedState(),new Limit(0))).toThrow("recursion limit f at boundary");
  const deeper={...cx,items_of_instance:(node:string)=>node==="f"?cx.items_of_instance(node):[{node:"f<T>",span:"past"}]};
  expect(()=>collect_items_root(deeper,root,new SharedState(),limit)).toThrow("recursion limit f at past");
});

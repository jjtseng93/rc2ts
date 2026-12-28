import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {sourceOptions} from "../src/source-options";
import {BTreeSet} from "../src/ordered-map";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {linkedVisitor} from "../src/walk-lists";
import {Lists,successors} from "../src/collection-lists";
import {newtype_index} from "../src/collection-ordered";
import {walkingCollector} from "../src/walk-collect";
import {buildProbe} from "./native-audit";

test("ordered copy keys compare by value, including independently constructed duplicates",()=>{
  type Pair={a:number;b:number};
  const set=BTreeSet.default((x:Pair,y:Pair)=>x.a-y.a||x.b-y.b);
  for(const a of [2,1,0])for(const b of [1,0,2]){
    expect(set.contains({a,b})).toBe(false);
    expect(set.insert({a,b})).toBe(true);
    expect(set.insert({a,b})).toBe(false);
    expect(set.contains({a,b})).toBe(true);
  }
  expect(set.len()).toBe(9);
  expect([...set.iter()]).toEqual(Array.from({length:9},(_,i)=>({a:Math.floor(i/3),b:i%3})));
});

// Test the provider and consumer together, including nested Option and
// tuple patterns, projection indexes, duplicate uses and InlineAsm output.
const bodyFixture=`
import type {InlineAsmRegOrRegClass} from "types/rustc_target/asm";
import type {InlineAsmMacro,UnwindAction} from "types/rustc_middle/mir/syntax";
import type {InlineAsmOptions} from "types/rustc_ast/ast";
import {Body,Local,SourceInfo,Span,Ty,TyConst,Place,RETURN_PLACE} from "@/rustc_middle/mir/walk";
import {OwnedVec} from "@rc2ts/collections";
const span={} as Span,ty={} as Ty<unknown>,source_info=SourceInfo.outermost(span);
const one=1 as Local,other=2 as Local;
const ref:Place<unknown>={local:one,projection:[]};
const reg={} as InlineAsmRegOrRegClass;
const body:Body<unknown>={
 span,coroutine:{yield_ty:ty,resume_ty:null},source_scopes:Array.from({length:1},()=>({span,parent_scope:null,inlined:null,inlined_parent_scope:null})),
 required_consts:null,var_debug_info:OwnedVec.new(),user_type_annotations:Array.from({length:1},()=>({span,inferred_ty:ty})),
 local_decls:Array.from({length:3},()=>({ty,user_ty:null,source_info})),
 basic_blocks:Array.from({length:2},(_,i)=>({
   statements:[
    {source_info,kind:{kind:"StorageLive",StorageLive:one},debuginfos:[]},
    {source_info,kind:{kind:"Assign",Assign:{lhs:ref,rvalue:{kind:"CopyForDeref",CopyForDeref:ref}}},debuginfos:[]},
    {source_info,kind:{kind:"PlaceMention",PlaceMention:{local:other,projection:[{kind:"Index",Index:one}]}},debuginfos:[]},
    {source_info,kind:{kind:"StorageDead",StorageDead:other},debuginfos:[]}
   ],
   after_last_stmt_debuginfos:[{kind:"InvalidAssign",InvalidAssign:one}],
   terminator:{source_info,kind:i===0?{tag:"Return"}:{tag:"InlineAsm",asm_macro:{} as InlineAsmMacro,template:[],options:{} as InlineAsmOptions,line_spans:[span],targets:[],unwind:{} as UnwindAction,operands:[
     {tag:"Const",value:{span,user_ty:null,const_:{tag:"Ty",data:[ty,{} as TyConst<unknown>]}}},
     {tag:"In",reg,value:{tag:"Move",payload:ref}},
     {tag:"Out",reg,late:false,place:null},
     {tag:"InOut",reg,late:true,in_value:{tag:"Copy",payload:ref},out_place:{local:other,projection:[]}},
     {tag:"Out",reg,late:false,place:ref},
     {tag:"InOut",reg,late:false,in_value:{tag:"Copy",payload:ref},out_place:null}
   ]}}
 }))
};
`;
const mixed=bodyFixture+`
import {find} from "./rustc_borrowck/src/diagnostics/find_all_local_uses";
function signature(local:Local){
 const result=find(body,local),ids:string[]=[];
 for(const p of result)ids.push(Number(p.block)+"/"+Number(p.statement_index));
 return ids.join();
}
if(signature(one)!=="0/0,0/1,0/2,0/4,1/0,1/1,1/2,1/4")throw Error("ordered unique uses");
if(signature(other)!=="0/2,0/3,1/2,1/3,1/4")throw Error("filtered local");
if(signature(RETURN_PLACE)!=="0/4")throw Error("terminator");
`;

const lists=bodyFixture+`
import {LocalUseMap} from "./rustc_borrowck/src/type_check/liveness/local_use_map";
import {DenseLocationMap} from "./rustc_mir_dataflow/src/points";
import {Iterator,IndexedRows} from "@rc2ts/collections";
import {BasicBlock} from "rustc_middle/mir/@Locations";
const statements=[];
for(const block of body.basic_blocks){
 const n=block.statements.length;
 statements.push({statements:{len(){return n;}}});
}
const points=DenseLocationMap.new({basic_blocks:new IndexedRows(statements,BasicBlock)});
const uses=LocalUseMap.build(new Iterator([one,other]),points,body);
if([...uses.defs(one)].join()!=="9,6,5,1,0")throw Error("missing definition at point zero");
if([...uses.uses(one)].join()!=="9,9,9,7,6,2,1")throw Error("duplicate use");
if([...uses.defs(other)].join()!=="9,8,3")throw Error("StorageDead");
if([...uses.uses(other)].join()!=="7,2")throw Error("unrelated local");
if([...uses.drops(other)].length||[...uses.uses(RETURN_PLACE)].length)throw Error("unselected");
const empty=LocalUseMap.build(new Iterator<Local>([]),points,body);
if([...empty.defs(one)].length)throw Error("empty selection");
`;

test("node keys, separate nullable head vectors and resumable successor chains",()=>{
  const nodes=Lists.new<number,{value:number}>(newtype_index<number>(0));
  expect(nodes.push({value:1})).toBe(0);
  expect(()=>nodes.push({value:2})).toThrow();
  expect(()=>nodes.at(-1)).toThrow();
  const heads=Lists.from_elem<number,number|null>(null,[0]),other=heads.clone();
  heads.set(0,0);
  expect(heads.at(0)).toBe(0);
  expect(other.at(0)).toBeNull();
  let steps=0;
  const chain=successors<number>(2,n=>{steps++;return n===0?null:n-1;}).map(n=>n);
  expect(steps).toBe(0);
  for(const x of chain){expect(x).toBe(2);break;}
  expect([...chain]).toEqual([1,0]);
  expect([...chain]).toEqual([]);
});

for(const arch of ["arm64","x64"] as const)test("full immutable MIR traversal and ordered collector on "+arch,async()=>{
  const root=join(import.meta.dir,"../compiler"),dir=mkdtempSync(join(tmpdir(),"mir-walk-"));
  try{
    const options=["--compiler-targets"];
    // The same use item is an external path without a registry and a
    // concrete struct in a pinned package when dependencies are loaded.
    if(arch==="arm64"){
      const registry=join(dir,"registry"),dep=join(registry,"thin-vec-0.2.21"),lock=join(dir,"Cargo.lock");
      await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"');
      await Bun.write(join(dep,"src/lib.rs"),"pub struct ThinVec<T>(Vec<T>);");
      await Bun.write(lock,'[[package]]\nname="rustc_middle"\nversion="0.0.0"\ndependencies=["thin-vec"]\n'+
        '[[package]]\nname="thin-vec"\nversion="0.2.21"\nsource="registry+https://example.invalid"');
      options.push("--registry="+registry,"--lockfile="+lock);
    }
    const idx=translationIndex(root,dir,hostCfg(arch),sourceOptions(options));
    const file=join(root,"rustc_borrowck/src/diagnostics/find_all_local_uses.rs");
    const src=readFileSync(file,"utf8"),target=idx.target(file),res=idx.resolver(file,target,()=>undefined,true);
    const render=(rs:string)=>walkingCollector(configuredItems(rustTokens(rs,"docs"),res.cfg!).tokens,res.recordIndex!);
    const ts=translate(src,target,res);
    expect(similarity(src,ts)).toBeGreaterThanOrEqual(.60);
    expect(ts).toContain("visitor.visit_body(body);");
    expect(render(src.replaceAll("find","尋找").replaceAll(/\bvisitor\b/g,"訪問者").replace("Find all","🔎 Find all")))
      .toContain("訪問者.visit_body(body);");
    for(const changed of [
      src.replace("insert(location)","insert(Location::START)"),
      src.replace("local ==","local !="),
      src.replace("visit_local(","visit_local_decl("),
      src.replace("visit_body(body)","visit_local(body)"),
      src.replace("use std::collections","use crate::collections"),
    ])expect(render(changed)).toBeUndefined();
    const scope=res.recordIndex!().scope,traits=scope.find(["Visitor"])!.owner.source().tokens;
    const vector=scope.find(["Body"])!.owner.find(["ThinVec"])!;
    if(arch==="arm64")expect(vector.owner.registry).toBe("thin-vec-0.2.21");
    else expect(vector.external).toBe("thin_vec::ThinVec");
    const start=traits.indexOf("super_body");
    expect(start).toBeGreaterThan(0);
    traits[start]="unknown_default";
    expect(render(src)).toBeUndefined();
    traits[start]="super_body";
    expect(render(src)).toBe(ts);
    await Bun.write(target,ts);
    const tree=new Map([[file,ts]]),modules:string[]=[];
    for(const id of ["rustc_mir_dataflow/src/points","rustc_borrowck/src/def_use","rustc_borrowck/src/type_check/liveness/local_use_map"]){
      const src=join(root,id+".rs"),out=idx.target(src),rs=readFileSync(src,"utf8");
      const resolver=idx.resolver(src,out,dep=>tree.get(dep),true),code=translate(rs,out,resolver);
      expect(similarity(rs,code)).toBeGreaterThanOrEqual(.60);
      await Bun.write(out,code);tree.set(src,code);modules.push(out);
      if(rs.includes("successors(")){
        const run=(s:string)=>linkedVisitor(configuredItems(rustTokens(s,"docs"),resolver.cfg!).tokens,resolver);
        expect(run(rs.replaceAll("first_def_at","定義").replaceAll("first_use_at","使用")))
          .toContain(".定義.at(local)");
        for(const change of [
          rs.replace("index].next","index].point_index"),
          rs.replace("contains(local)","contains(other)"),
          rs.replace("point_from_location(location)","entry_point(location)"),
          rs.replace("DefUse::Use","DefUse::Drop"),
          rs.replace("first_appearance = Some","first_appearance = None"),
        ])expect(()=>run(change)).toThrow();
      }
    }
    await idx.writePaths(tree,true);
    const config=join(dir,"tsconfig.json"),paths=JSON.parse(readFileSync(config,"utf8")).compilerOptions.paths;
    const walk=resolve(dir,paths["@/rustc_middle/mir/visit/walk"][0]);
    const provider=readFileSync(walk,"utf8");
    expect(provider).toContain("this.visit_local(");
    expect(provider).toContain("this.visit_terminator(");
    expect(provider).toContain("NonUse(data:NonUseContext)");
    expect(provider).toContain("AscribeUserTy: (v3: Variance)");
    const entry=join(dir,"check.ts");
    await Bun.write(entry,mixed);
    const chains=join(dir,"chains.ts");
    await Bun.write(chains,lists);
    for(const path of [target,walk,resolve(dir,paths["@/rustc_middle/mir/walk"][0]),entry,...modules,chains]){
      const {probe,causes,log}=buildProbe(dir,path,config);
      if(causes)throw Error(path+"\n"+log);
      if(path===entry||path===chains)for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        if(run.exitCode!==0)throw Error(run.stderr.toString());
        expect(run.exitCode).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

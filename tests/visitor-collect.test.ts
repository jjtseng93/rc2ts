import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {DenseBitSet} from "../src/bit_set";
import {moduleIndex} from "../src/modules";
import {configuredItems,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {collectingVisitor} from "../src/visitor-collect";
import {Visitor,type PlaceContext} from "../output/rustc_middle/src/mir/visit.api";
import {Location,type Local,type Place,type PlaceRef,type PlaceElem,type Span,type SourceScope,type Ty} from "../output/rustc_middle/src/mir/mod.view";
import {buildProbe} from "./native-audit";

test("membership and insertion flags at signed and unsigned word boundaries",()=>{
  for(const size of [0,1,31,32,33,63,64,65]){
    const set=DenseBitSet.new_empty(size);
    for(let i=size-1;i>=0;i--){
      expect(set.contains(i)).toBe(false);
      expect(set.insert(i)).toBe(true);
      expect(set.insert(i)).toBe(false);
    }
    for(const bad of [-1,size,size+1,.5,NaN,Infinity,2**32]){
      expect(()=>set.contains(bad)).toThrow(RangeError);
      expect(()=>set.insert(bad)).toThrow(RangeError);
    }
    for(let i=0;i<size;i++)expect(set.contains(i)).toBe(true);
  }
  for(const size of [-1,1.2,NaN,Infinity])expect(()=>DenseBitSet.new_empty(size)).toThrow(RangeError);
});

test("the default traversal visits prefixes in reverse and keeps non-use contexts",()=>{
  const events:string[]=[];
  class Walk extends Visitor<unknown>{
    visit_local(local:Local,context:PlaceContext,location:Location){
      expect(location).toEqual(Location.START);
      expect(Number(location.block)).toBe(0);
      expect(location.statement_index).toBe(0);
      events.push([local,context.tag,context.data].join(":"));
    }
    visit_projection_elem(base:PlaceRef<unknown>,elem:PlaceElem<unknown>,context:PlaceContext,location:Location){
      events.push(elem.kind+":"+base.projection.length);
      super.visit_projection_elem(base,elem,context,location);
    }
    visit_span(_span:Span){events.push("span");}
    visit_source_scope(_scope:SourceScope){events.push("scope");}
    visit_ty(_ty:Ty<unknown>){events.push("ty");}
  }
  const place:Place<unknown>={local:3 as Local,projection:[
    {kind:"Index",Index:4 as Local},{kind:"Deref"},{kind:"Index",Index:5 as Local}
  ]};
  const visitor=new Walk();
  const record={
    name:"🙂",source_info:{span:{} as Span,scope:0 as SourceScope},
    argument_index:null,composite:null,value:{kind:"Place" as const,Place:place},
  };
  visitor.visit_var_debug_info(record);
  expect(events).toEqual(["span","scope","3:NonUse:VarDebugInfo","Index:2","5:NonUse:VarDebugInfo",
    "Deref:1","Index:0","4:NonUse:VarDebugInfo"]);
  events.length=0;
  visitor.visit_place(place,{tag:"MutatingUse",data:"Projection"},Location.START);
  expect(events).toEqual(["3:MutatingUse:Projection","Index:2","5:NonMutatingUse:Copy",
    "Deref:1","Index:0","4:NonMutatingUse:Copy"]);
  expect(()=>visitor.visit_var_debug_info({...record,composite:{ty:{} as Ty<unknown>,projection:[{kind:"Deref"}]}})).toThrow();
  expect(events.at(-1)).toBe("ty");
});

test("verify macro dispatch, bit operations, exported record routes and incremental aliases",async()=>{
  const root=join(import.meta.dir,"../compiler"),dir=mkdtempSync(join(tmpdir(),"visitor-"));
  try{
    const idx=moduleIndex(root,dir);
    const file=join(root,"rustc_mir_dataflow/src/debuginfo.rs"),target=idx.target(file),src=readFileSync(file,"utf8");
    const resolver=idx.resolver(file,target,()=>undefined,true),scope=resolver.recordIndex!().scope;
    const render=(rs:string)=>collectingVisitor(configuredItems(rustTokens(rs,"docs"),resolver.cfg!).tokens,resolver.recordIndex!);
    const ts=translate(src,target,resolver);
    expect(similarity(src,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("visitor.visit_var_debug_info(debuginfo);");
    expect(render(src.replaceAll("debuginfo_locals","讀取").replaceAll(/\bvisitor\b/g,"訪問者").replace("Return the","🧩 Return the")))
      .toContain("訪問者.visit_var_debug_info(debuginfo)");
    expect(render(src.replace("insert(local)","insert(0)"))).toBeUndefined();
    expect(render(src.replace("visit_var_debug_info(debuginfo)","visit_local(debuginfo)"))).toBeUndefined();
    const provider=scope.find(["DenseBitSet"])!.owner.source();
    for(const method of ["new_empty","insert","contains"]){
      const impl=provider.implementations.find(d=>d.row.includes(method))!;
      const original=impl.row;
      impl.row=original.map(t=>t===method?"別的函式":t);
      expect(render(src)).toBeUndefined();
      impl.row=original;
    }
    const trait=scope.find(["Visitor"])!.owner.source();
    const forward=trait.tokens.indexOf("super_var_debug_info");
    expect(forward).toBeGreaterThan(0);
    trait.tokens[forward]="super_source_info";
    expect(render(src)).toBeUndefined();
    trait.tokens[forward]="super_var_debug_info";
    const data=scope.find(["Body"])!.owner.source();
    for(const name of ["syntax","consts","statement"]){
      const i=data.uses.findIndex(r=>r.join("")==="pubuse"+name+"::*;");
      expect(i).toBeGreaterThanOrEqual(0);
      const saved=data.uses[i];
      data.uses[i]=saved.slice(1);
      expect(render(src)).toBeUndefined();
      data.uses[i]=saved.map(t=>t===name?"other":t);
      expect(render(src)).toBeUndefined();
      data.uses[i]=saved;
    }
    expect(render(src)).toBe(ts);
    await Bun.write(target,ts);
    await idx.writePaths(new Map([[file,ts]]),true);
    const config=()=>JSON.parse(readFileSync(join(dir,"tsconfig.json"),"utf8"));
    const paths=config().compilerOptions.paths;
    const path=(key:string)=>resolve(dir,paths[key][0]);
    const content=(key:string)=>readFileSync(path(key),"utf8");
    expect(content("@rc2ts/bit_set")).toContain("export class DenseBitSet");
    const view=content("@/rustc_middle/mir/view");
    for(const item of ["interface PlaceRef","interface Place","type Const<"])expect(view).toContain("export "+item);
    const types=content("types/rustc_middle/mir");
    for(const [name,provider] of [
      ["ConstValue","type:rustc_middle::mir::consts::ConstValue"],
      ["UnevaluatedConst","type:rustc_middle::mir::consts::UnevaluatedConst"],
      ["PlaceWrapperTy","enum:rustc_middle::mir::syntax::PlaceWrapperTy"],
    ]){
      expect(types).toContain('export type { '+name+' } from "'+provider+'";');
      expect(content(provider)).toMatch(new RegExp("export (type|enum) "+name+"\\b"));
    }
    await moduleIndex(root,dir).writePaths(new Map(),true);
    expect(config().compilerOptions.paths["@rc2ts/bit_set"]).toEqual(paths["@rc2ts/bit_set"]);
    await moduleIndex(root,dir).writePaths(new Map([[file,"export {};"]]),true);
    expect(config().compilerOptions.paths["@rc2ts/bit_set"]).toBeUndefined();
    expect(config().rc2ts?.bitSetUsers).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("alternate entry points, ownership, conditionals and modified trait bodies are translated",async()=>{
  const root=join(import.meta.dir,"../compiler"),dir=mkdtempSync(join(tmpdir(),"visitor-alternate-"));
  try{
    const idx=moduleIndex(root,dir);
    const src=join(root,"rustc_mir_dataflow/src/debuginfo.rs"),entry=idx.target(src),org=readFileSync(src,"utf8");
    const r=idx.resolver(src,entry,()=>undefined,true),ctx=r.recordIndex!();
    const impl=org.slice(org.indexOf("struct DebuginfoLocals")).replace("self.0.insert(local);",`let copy = local;
        if !self.0.contains(copy) {
            self.0.insert(copy);
        }`);
    const rs=org.slice(0,org.indexOf("///"))+impl+`
pub fn selected(body: &Body<'_>, key: Local, enabled: bool) -> DenseBitSet<Local> {
    let length = body.local_decls.len();
    let mut seed = DenseBitSet::new_empty(length);
    if enabled { seed.insert(key); }
    let mut visitor = DebuginfoLocals(seed);
    for row in &body.var_debug_info {
        visitor.visit_var_debug_info(row);
        visitor.visit_var_debug_info(row);
    }
    return visitor.0;
}
`+org.slice(org.indexOf("///"),org.indexOf("struct DebuginfoLocals"));
    const trait=ctx.scope.find(["Visitor"])!.owner.source();
    const target=trait.tokens.indexOf("visit_source_info",trait.tokens.lastIndexOf("super_var_debug_info"));
    expect(target).toBeGreaterThan(0);
    const frame=trait.tokens.indexOf(";",target)+1;
    trait.tokens.splice(frame,0,...rustTokens("self.visit_source_info(source_info);"));
    const render=(text:string)=>collectingVisitor(configuredItems(rustTokens(text,"docs"),r.cfg!).tokens,r.recordIndex!);
    const mir=ctx.scope.find(["Body"])!.owner;
    const f=mir.find(["VarDebugInfoFragment"])!,fragment=f.owner.source().items.get(f.name)!;
    const first=fragment.row.indexOf("pub",fragment.start+1),next=fragment.row.indexOf("pub",first+1);
    expect(next).toBeGreaterThan(first);
    fragment.row.splice(first,fragment.row.length-first-1,...fragment.row.slice(next,-1),...fragment.row.slice(first,next));
    const e=mir.find(["ProjectionElem"])!,variant=e.owner.source().items.get(e.name)!;
    variant.row.splice(variant.row.length-1,0,"PassThrough",",");
    expect(render(rs)).toBeUndefined(); // A new variant needs a matching visitor arm.
    const arm=trait.tokens.indexOf("=>",trait.tokens.lastIndexOf("Wrap"));
    expect(arm).toBeGreaterThan(0);
    trait.tokens.splice(arm,0,...rustTokens("| ProjectionElem::PassThrough"));
    expect(render(rs.replace("let mut seed","let seed"))).toBeUndefined();
    expect(render(rs.replace("seed.insert(key)","seed.insert(enabled)"))).toBeUndefined();
    expect(render(rs.replace("return visitor.0;","return seed;"))).toBeUndefined();
    expect(render(rs.replace("return visitor.0;","return key;"))).toBeUndefined();
    const ts=translate(rs,entry,r);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("if (!this._0.contains(copy))");
    expect(ts).toContain("let seed = DenseBitSet.new_empty<Local>(length);");
    expect(ts.match(/visitor\.visit_var_debug_info\(row\)/g)).toHaveLength(2);
    await Bun.write(entry,ts);
    await idx.writePaths(new Map([[src,ts]]),true);
    const conf=join(dir,"tsconfig.json");
    const visit=JSON.parse(readFileSync(conf,"utf8")).compilerOptions.paths["@/rustc_middle/mir/visit"][0];
    expect(readFileSync(resolve(dir,visit),"utf8").match(/this\.visit_source_info\(source_info\)/g)).toHaveLength(2);
    expect(readFileSync(resolve(dir,visit),"utf8")).toContain('case "PassThrough"');
    const view=JSON.parse(readFileSync(conf,"utf8")).compilerOptions.paths["@/rustc_middle/mir/view"][0];
    const data=readFileSync(resolve(dir,view),"utf8");
    expect(data).toContain("PassThrough: [],");
    expect(data).toContain("projection: PlaceElem<$tcx>[],\n    ty: Ty<$tcx>");
    const extra=join(dir,"probe.ts");
    await Bun.write(extra,`import {selected} from "./rustc_mir_dataflow/src/debuginfo";
import {Indexed,OwnedVec} from "@rc2ts/collections";
import type {Body,Local,VarDebugInfo,Span,SourceScope} from "@/rustc_middle/mir/view";
import type {LocalDecl} from "types/rustc_middle/mir";
const rows=OwnedVec.new<VarDebugInfo<unknown>>(),key=32 as Local;
const input:Body<unknown>={
    local_decls:Indexed.from_fn_n((_:Local)=>({} as LocalDecl<unknown>),33),
    var_debug_info:rows,
};
rows.push({name:"🎈",source_info:{span:{} as Span,scope:0 as SourceScope},argument_index:null,composite:null,
    value:{kind:"Place",Place:{local:3 as Local,projection:[]}}});
for(const on of [false,true]){
    const seen=selected(input,key,on);
    console.log(seen.contains(3 as Local),seen.contains(key));
}
`);
    const {probe,causes,log}=buildProbe(dir,extra,conf);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override="+conf,extra],[probe]]){
      const run=Bun.spawnSync(cmd);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("true false\ntrue true\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("mixed places, constants and composite projections agree in JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"visitor-aot-"));
  try{
    const entry=join(import.meta.dir,"visitor-collect-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe(
        "0 true\n1 false\n31 true\n32 true\n33 false\n63 true\n64 true\n65 false\n"+
        [31,32,33,63,64,65].map(n=>n+" true true false\n").join(""));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

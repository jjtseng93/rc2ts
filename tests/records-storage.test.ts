import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {Arc,OnceLock} from "../src/collections";
import {indexedVector} from "../src/collection-types";
import {storageProjection} from "../src/shared-storage";
import {buildProbe} from "./native-audit";

test("sharing, releasing and replacing a handle preserve the old owner's data",()=>{
  const a=Arc.new(41),b=Arc.clone(a);
  expect(Arc.ptr_eq(a,b)).toBe(true);
  expect(Arc.get_mut(a)).toBeNull();
  const c=Arc.new(43,b);
  expect(Arc.ptr_eq(a,c)).toBe(false);
  expect(()=>Arc.clone(b)).toThrow("released");
  expect(()=>b.release()).toThrow("released");
  expect(a.value).toBe(41);
  Arc.get_mut(a)!.value=42;
  expect(a.value).toBe(42);
  expect(c.value).toBe(43);
  a.release();
  c.release();
});

test("a failed or reentrant initializer leaves OnceLock available for retry",()=>{
  const lock=new OnceLock<number>();
  expect(lock.get()).toBeNull();
  expect(()=>lock.get_or_init(()=>{throw Error("first");})).toThrow("first");
  expect(()=>lock.get_or_init(()=>lock.get_or_init(()=>1))).toThrow("recursive");
  expect(lock.get()).toBeNull();
  expect(lock.get_or_init(()=>0)).toBe(0);
  expect(lock.get_or_init(()=>{throw Error("unexpected");})).toBe(0);
  expect(lock.get()).toBe(0);
});

test("transparent indexed storage and shared default caches preserve their borrow semantics",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-storage-")),compiler=join(import.meta.dir,"../compiler");
  try{
    const out=join(dir,"out"),idx=moduleIndex(compiler,out);
    const file=join(compiler,"rustc_mir_transform/src/remove_storage_markers.rs"),entry=idx.target(file);
    const ctx=idx.resolver(file,entry,()=>undefined,true).recordIndex!();
    const parent=ctx.scope.find(["Body"])!.owner,b=parent.find(["BasicBlocks"])!;
    const view=storageProjection(ctx,b,parent);
    expect(similarity(view.source,view.ts)).toBeGreaterThanOrEqual(.6);
    expect([...view.ops.keys()]).toEqual(["as_mut","as_mut_preserves_cfg"]);
    expect(view.ts).toContain("private cache: Arc<CfgCache>");
    expect(view.ts).toContain("#predecessors = new OnceLock<Predecessors>();");
    expect(view.ts).toContain("IndexVec<BasicBlock, SmallVec<[BasicBlock, 4]>>");
    expect(view.ts).not.toContain("dominators()");
    expect(view.source).not.toContain("StableHashCtxt");
    const spec=ctx.provide(b.owner,"storage",view.ts,"@/rustc_middle/mir/basic_blocks");
    // The owner of the field supplies the element and index types. The
    // temporary test facade only forwards those verified Rust declarations.
    const types=ctx.typeImport(parent,["BasicBlockData"]);
    expect(ctx.typeImport(parent,["BasicBlock"])).toBe(types);
    ctx.provide(parent,"test",'export type { BasicBlock, BasicBlockData } from "'+types+'";\n',"@/rustc_middle/mir",true);
    const code=`import { BasicBlocks } from "${spec}";
import { Arc, OnceLock } from "@rc2ts/collections";
const blocks=BasicBlocks.new([]);
const first=blocks.cfg_cache();
const data=blocks.as_mut_preserves_cfg();
const second=blocks.cfg_cache();
console.log(Arc.ptr_eq(first,second),Arc.get_mut(first)===null);
second.release();
console.log(data===blocks.as_mut());
const fresh=blocks.cfg_cache();
console.log(Arc.ptr_eq(first,fresh),Arc.get_mut(first)!==null);
const previous=fresh.value;
first.release();
fresh.release();
blocks.as_mut();
const current=blocks.cfg_cache();
console.log(previous!==current.value);
current.release();
const lock=new OnceLock<string>();
console.log(lock.get_or_init(()=>"初次🚀"),lock.get_or_init(()=>"再試"));
`;
    await Bun.write(entry,code);
    const save=()=>idx.writePaths(new Map([[file,code]]));
    await save();
    const config=join(out,"tsconfig.json");
    const {probe,causes,log}=buildProbe(dir,entry,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("true true\ntrue\nfalse true\ntrue\n初次🚀 初次🚀\n");
    }
    await idx.writePaths(new Map(),true);
    const paths=JSON.parse(readFileSync(config,"utf8")).compilerOptions.paths;
    expect(paths["@rc2ts/collections"][0]).toEndWith("/src/collections.ts");

    // Change tokens in this index only, never the vendored sources.
    const iv=b.owner.find(["IndexVec"])!,slice=iv.owner.find(["IndexSlice"])!;
    const iter=slice.owner.source().implementations.find(d=>d.row.includes("iter_mut"))!;
    expect(indexedVector(iv)).toBe(true);
    const original=iter.row;
    iter.row=iter.row.map((t,i)=>t==="iter_mut"&&original[i-1]==="."?"reversed":t);
    expect(indexedVector(iv)).toBe(false);
    expect(()=>storageProjection(ctx,b,parent)).toThrow();
    iter.row=original;
    const impl=b.owner.source().implementations.find(d=>d.row.includes("as_mut_preserves_cfg"))!;
    impl.row=impl.row.map(t=>t==="as_mut_preserves_cfg"?"更新內容":t);
    const renamed=storageProjection(ctx,b,parent);
    expect(renamed.ops.has("更新內容")).toBe(true);
    expect(renamed.ts).toContain("更新內容(): IndexVec");
    impl.row=impl.row.map(t=>t==="get_mut"?"clone":t);
    expect(()=>storageProjection(ctx,b,parent)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

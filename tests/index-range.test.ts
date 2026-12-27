import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {sourceOptions} from "../src/source-options";
import {hostCfg,rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {orderedTests} from "../src/ordered-tests";
import {newtype_index,indexOption,size_of,Range} from "../src/collections";
import {buildProbe} from "./native-audit";

test("Option nesting counts excluded u32 values, then uses the first explicit tag",()=>{
  for(const n of [0,1,2,5,15]){
    const key=newtype_index(0xffffffff-n);
    expect(size_of(key)).toBe(4);
    let t=indexOption(key);
    for(let i=0;i<n;i++){
      expect(size_of(t)).toBe(4);
      t=indexOption(t);
    }
    expect(size_of(t)).toBe(8);
    expect(()=>indexOption(t)).toThrow();
    expect(()=>key.from_u32(0x1_0000_0000-n)).toThrow();
  }
  expect(Range(8,6).size_hint()).toEqual([0,0]);
  expect(Range(2,2).rev().collect()).toEqual([]);
  const rev=Range<number>(3,6).rev();
  expect(rev.next().value).toBe(5);
  expect(rev.collect()).toEqual([4,3]);
  expect(rev.collect()).toEqual([]);
});

test("a bounded private newtype runs the original nested Option and Step tests",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-index-tests-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_index/src/vec/tests.rs"),source=readFileSync(file,"utf8");
    let prior:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(prior)expect(ts).toBe(prior);
      prior=ts;
      expect(ts).toContain("size_of(Option(Option(");
      expect(ts).toContain("range.rev().collect()");
      const change=(s:string)=>orderedTests(rustTokens(s),resolver);
      expect(change(source.replaceAll("range =","values =").replaceAll("range.","values."))).toContain("values.size_hint()");
      for(const [a,b] of [["#[orderable]",""],["0xFFFF_FFFA","0xFFFF_FFFB"],["range.count()","range.unknown()"],
        ["from_u32(1)","from_u64(1)"],["size_of::<MyIdx>()","size_of::<usize>()"]]){
        expect(change(source.replace(a,b))).toBeUndefined();
      }
      await Bun.write(target,ts);await index.writePaths(new Map([[file,ts]]));
      const {causes,probe,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,target],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
      const bad=change(source.replace("range.count(), 3","range.count(), 4"));
      expect(bad).toContain("range.count(), 4");
      await Bun.write(target,bad!);
      expect(Bun.spawnSync([process.execPath,target],{cwd:dir}).exitCode).not.toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

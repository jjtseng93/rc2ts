import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {gen} from "../src/host-gen";
import {hostModule} from "../src/host-module";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

function execute(dir:string,target:string,out:string){
  const {causes,probe,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
  expect(causes,log).toBe(0);
  for(const cmd of [[process.execPath,target],[probe]]){
    const run=Bun.spawnSync(cmd,{cwd:out});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe("");
  }
}

test("gen suspends after one item and cannot expose the owned generator",()=>{
  const events:string[]=[];
  function* sequence(){
    events.push("start");
    yield 0;
    events.push("again");
    yield 42;
    events.push("done");
  }
  const other=sequence(),proto=Object.getPrototypeOf(other),close=other.return;
  const it=gen(sequence);
  expect(events).toEqual([]);
  expect(Reflect.ownKeys(it)).toEqual([]);
  expect(it.next()).toBe(0);
  expect(events).toEqual(["start"]);
  expect(it.next()).toBe(42);
  expect(events).toEqual(["start","again"]);
  expect(it.next()).toBeNull();
  expect(it.next()).toBeNull();
  expect(events).toEqual(["start","again","done"]);
  expect(Object.getPrototypeOf(other)).toBe(proto);
  expect(sequence().return).toBe(close);
  expect(other.next()).toEqual({value:0,done:false});
  expect(other.return()).toEqual({value:undefined,done:true});
  expect(other.next().done).toBe(true);
});

test("upstream gen blocks retain yield, loop, return and shadowing on both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-yield-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_codegen_cranelift/example/gen_block_iterate.rs"),source=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=moduleIndex(root,out,hostCfg(arch),undefined,undefined,undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("return gen(function* () {");
      expect(ts).toContain("for (let x = 3; x < 6; x++)");
      expect(ts).toContain("yield $x;");
      expect(ts).toContain("assert_eq($iter.next(), None);");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      execute(dir,target,out);
      // Bundle an independent generator with the upstream entry. Its
      // mutations are visible only after each corresponding resume.
      const combined=join(out,"combined.ts");
      await Bun.write(combined,`import "./rustc_codegen_cranelift/example/gen_block_iterate";
import {gen,assert_eq} from "@rc2ts/host";
let calls=0;
const it=gen(function* (){
  calls++;
  yield 8;
  calls++;
  yield 11;
});
assert_eq(calls,0);
assert_eq(it.next(),8);
assert_eq(calls,1);
assert_eq(it.next(),11);
assert_eq(calls,2);
assert_eq(it.next(),null);
assert_eq(it.next(),null);`);
      execute(dir,combined,out);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("defer both range bounds, stop early, and reject unsupported yields or cleanup",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-gen-range-"));
  try{
    const root=join(dir,"src"),out=join(dir,"out"),file=join(root,"sequence.rs");
    const source=`#![feature(gen_blocks)]
fn bound(n: u32) -> u32 { assert!(n != 77); n }
fn numbers(start: u32, end: u32) -> impl Iterator<Item=u32> {
    let mut label = "🔭 星".to_string();
    gen move {
        yield 42;
        for start in bound(start)..=bound(end) {
            if start == 9 { return; }
            if label == "🔭 星" { label.clear(); }
            yield start;
        }
        assert!(label == "");
        yield 0;
    }
}
fn main() {
    let mut deferred = numbers(77, 77);
    assert_eq!(deferred.next(), Some(42));
    let mut stopped = numbers(8, 12);
    assert_eq!(stopped.next(), Some(42));
    assert_eq!(stopped.next(), Some(8));
    assert_eq!(stopped.next(), None);
    assert_eq!(stopped.next(), None);
    let mut other = numbers(4294967295, 4294967295);
    assert_eq!(other.next(), Some(42));
    assert_eq!(other.next(), Some(4294967295));
    assert_eq!(other.next(), Some(0));
    assert_eq!(other.next(), None);
}`;
    await Bun.write(file,source);
    const cfg=hostCfg(),index=moduleIndex(root,out,cfg,new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:["sequence.rs"]});
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const run=(text:string)=>hostModule(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver.recordIndex!,cfg,true);
    const ts=translate(source,target,resolver);
    expect(run(source)).toBe(ts);
    expect(ts).toContain("for (let $start = bound(start), $range$end = bound(end); $start <= $range$end; $start++)");
    for(const [a,b] of [
      ["gen move","gen"],["Item=u32","Item=u64"],["yield 42","yield true"],
      ["yield start","yield None"],["bound(start)","bound(false)"],
      ["return;","return 1;"],["let mut label","let label"],
      ["let mut other","let other"],["other.next()","other.next(0)"],
      ["Some(42)","Some(true)"],["Some(42)","Some(4294967296)"],
      ["yield 42","let guard = Guard; yield 42"],["yield 42","yield 42; finally {}"],
      ["fn main()", "struct Guard; impl Drop for Guard { fn drop(&mut self) {} } fn main()"],
    ]){
      expect(source).toContain(a);
      expect(run(source.replace(a,b)),b).toBeUndefined();
    }
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    execute(dir,target,out);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

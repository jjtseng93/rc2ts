import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,relative} from "node:path";
import {tmpdir} from "node:os";
import {associatedImpl} from "../src/associated-impl";
import {mem} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const read=(file:string)=>readFileSync(file,"utf8");
const root=join(import.meta.dir,"../compiler");
const file=join(root,"rustc_middle/src/query/arena_cached.rs");

test("static association, lifetime, descriptor and input calls are checked against Rust declarations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-associated-"));
  try{
    const out=join(dir,"output"),index=moduleIndex(root,out),entry=index.target(file);
    const r=index.resolver(file,entry,()=>undefined,true);
    const source=read(file),run=(rs:string)=>associatedImpl(rustTokens(rs,true),r.recordIndex!,"@rc2ts/compat");
    const ts=translate(source,entry,r);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(read(join(import.meta.dir,"../output",relative(out,entry)))).toEndWith(ts);
    expect(ts).toContain("type Provided = Result<T, ErrorGuaranteed>;");
    expect(ts).toContain("if (mem.needs_drop())");
    expect(ts).toContain("tcx.arena.dropless.alloc(value)");
    expect(ts).toContain("value !== null ?");
    expect(ts.indexOf("/// The provide value")).toBeGreaterThan(ts.indexOf("type Provided = Option<T>"));
    await Bun.write(entry,ts);
    await index.writePaths(new Map([[file,ts]]));
    expect(read(join(out,"rustc_middle/src/ty/context.TyCtxt.input.d.ts"))).toContain("arena:");
    expect(read(join(out,"rustc_middle/src/arena.Arena.input.d.ts"))).toContain("rustc_arena::DroplessArena");
    expect(read(join(out,"rustc_arena/src/lib.DroplessArena.input.d.ts"))).toContain("alloc<T>(object: T): T;");
    const {causes,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);

    const renamed=source.replaceAll(/\bT\b/g,"Stored").replaceAll(/\bdo_alloc\b/g,"insert")
      .replace("value: Stored) -> Self","value: Self::Provided) -> Self");
    expect(run(renamed)).toContain("insert(tcx, typed_arena, value, mem)");
    for(const [before,after] of [
      ["type Provided = T;",""],["type Provided = T;","type Unexpected = T;"],
      ["type Provided = T;","type Allocated = T;"],["type Allocated = T;","type Allocated = ErrorGuaranteed;"],
      ["type Provided = T;","type Provided = Self::Missing;"],
      ["for &'tcx T {","for &'static T {"],["for &'tcx T {","for &'unknown T {"],
      ["value: T) -> Self","value: T) -> Self::Absent"],["value: T) -> Self","value: &T) -> Self"],
      ["type Provided = Option<T>;","type Provided = Option<ErrorGuaranteed>;"],
      ["do_alloc(tcx, typed_arena, value)","missing(tcx, typed_arena, value)"],
      ["do_alloc(tcx, typed_arena, value)","do_alloc(typed_arena, tcx, value)"],
      ["do_alloc(tcx, typed_arena, value)","do_alloc(tcx, typed_arena)"],
      ["do_alloc(tcx, typed_arena, value)","do_alloc(tcx, typed_arena, value); side_effect()"],
      ["value?)","value)"],["value?)","value??)"],["try {","{"],
      ["mem::needs_drop::<T>()","mem::needs_drop::<ErrorGuaranteed>()"],
      ["mem::needs_drop::<T>()","other::needs_drop::<T>()"],
      ["typed_arena.alloc(value)","typed_arena.alloc(tcx)"],["typed_arena.alloc(value)","typed_arena.private(value)"],
      ["tcx.arena.dropless.alloc(value)","tcx.gcx.arena.dropless.alloc(value)"],
      ["tcx.arena.dropless.alloc(value)","tcx.arena.absent.alloc(value)"],
      ["tcx.arena.dropless.alloc(value)","tcx.arena.dropless.alloc()"],
      ["-> &'tcx T {","-> &'static T {"],
    ]){
      expect(source).toContain(before);
      expect(run(source.replace(before,after)),after).toBeUndefined();
    }
    const first=source.slice(source.indexOf("impl<"),source.indexOf("impl<",source.indexOf("impl<")+1));
    expect(run(source+"\n"+first)).toBeUndefined();
    expect(run(source)).toBeDefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("a fresh trait with different binders and multiple operations projects its associated type",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-association-"));
  try{
    const src=join(dir,"compiler"),out=join(dir,"out"),base=join(src,"identity");
    const target=join(base,"src/lib.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="identity"\nversion="0.1.0"\nedition="2021"\n');
    const source=`pub trait Snapshot<'source> {
    type Stored: 'source;
    fn borrow_current_snapshot(current: Self::Stored) -> Self;
    fn borrow_previous_snapshot(previous: Self) -> Self::Stored;
}
impl<'a, Entry> Snapshot<'a> for &'a Entry {
    type Stored = &'a Entry;
    fn borrow_current_snapshot(current: &'a Entry) -> Self {
        // 接收者 🪶
        current
    }
    fn borrow_previous_snapshot(previous: Self) -> Self::Stored {
        previous
    }
}`;
    await Bun.write(target,source);
    const index=moduleIndex(src,out),entry=index.target(target),r=index.resolver(target,entry,()=>undefined,true);
    const ts=translate(source,entry,r);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("interface Snapshot<$source, Self,");
    expect(ts).toContain("function implRef<$a, Entry>()");
    expect(ts).toContain("type Stored = Entry;");
    expect(ts).toContain("接收者 🪶");
    expect(ts).toContain("return previous;");
    await Bun.write(entry,ts);
    const {causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    const api=await import(entry),snapshot={name:"🪶"};
    const methods=api.implRef();
    expect(methods.borrow_current_snapshot(snapshot)).toBe(snapshot);
    expect(methods.borrow_previous_snapshot(snapshot)).toBe(snapshot);
    const changed=source.replace("type Stored = &'a Entry;","type Stored = &'static Entry;")
      .replace("current: &'a Entry","current: &'static Entry");
    expect(associatedImpl(rustTokens(changed,true),r.recordIndex!,"@rc2ts/compat")).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("a descriptor is mandatory and only successful values reach the selected input allocator",()=>{
  expect(()=>new mem<unknown>(undefined as unknown as boolean)).toThrow("missing needs_drop information");
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-allocated-"));
  try{
    const entry=join(import.meta.dir,"associated-impl-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const child=Bun.spawnSync(cmd,{cwd:dir});
      expect(child.exitCode,child.stderr.toString()).toBe(0);
      expect(child.stdout.toString()).toBe("共享🦀 AAABBB\ntrue true AAABBBBA\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

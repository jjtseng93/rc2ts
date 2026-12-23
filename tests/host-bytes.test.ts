import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bytes,ByteSlice,compare_bytes} from "../src/host-api";
import {wordProgram} from "../src/host-word-program";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {decodeRustBytes,decodeRustString} from "../src/unescape";
import {buildProbe} from "./native-audit";

test("borrowed byte comparisons honor slice bounds, unsigned order, escapes and NUL",()=>{
  const raw=decodeRustBytes(String.raw`\0\x80\xffA`);
  expect([...bytes(raw).as_slice()]).toEqual([0,128,255,65]);
  expect(()=>decodeRustString("\\xff")).toThrow();
  expect(()=>decodeRustBytes("漢😀")).toThrow();
  expect(()=>decodeRustBytes("\\u{7f}")).toThrow();
  expect(decodeRustString("漢😀")).toBe("漢😀");
  const left=Uint8Array.of(255,0,128,255,1).subarray(1,4);
  const right=Uint8Array.of(1,0,128,127,255).subarray(1,4);
  expect(ByteSlice.len(left)).toBe(3n);
  expect(ByteSlice.as_ptr(left)).toBe(left);
  expect(compare_bytes(left,right,0n)).toBe(0n);
  expect(compare_bytes(left,right,2n)).toBe(0n);
  expect(compare_bytes(left,right,3n)).toBeGreaterThan(0n);
  expect(compare_bytes(right,left,3n)).toBeLessThan(0n);
  for(const n of [-1n,4n,1n<<64n])expect(()=>compare_bytes(left,right,n)).toThrow();
  expect(()=>compare_bytes(left,right.subarray(0,1),2n)).toThrow();
});

test("numeric entry functions validate the cfg-selected type, transmute and borrowed storage",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-byte-slice-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_codegen_gcc/tests/run/compare_bytes_signed_len.rs"),source=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,undefined,undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("type Length = i64;");
      expect(ts).not.toContain("type Length = i32;");
      expect(ts).toContain("let $len = transmute<Length, usize>(len, usize);");
      expect(ts).toContain("return compare_bytes(");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      const run=(text:string)=>wordProgram(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver.recordIndex!,cfg);
      expect(run(source)).toBe(ts);
      for(const [a,b] of [
        ["i64;","i32;"],["Length, usize","i64, u16"],["Length, usize","u64, usize"],
        ["unsafe { compare_bytes","{ compare_bytes"],["unsafe { std::mem","{ std::mem"],
        ["std::mem","std::ptr"],["std::intrinsics","std::other"],["std::hint","std::iter"],
        ["a.as_ptr()","a"],["a.as_ptr()","a.len()"],["a.len()","a.len(0)"],
        ["b: &[u8]","b: &[i8]"],["compare(a, b,","compare(a, 7,"],
        ['b"abc"','b"😀"'],['b"abc"','b"\\u{61}"'],['b"abc"','b"\\xg0"'],
        ["black_box(3)","black_box(3u64)"],["black_box(3)","black_box(9223372036854775808)"],
      ]){
        expect(source).toContain(a);
        expect(run(source.replace(a,b)),b).toBeUndefined();
      }
      const changed=source.replaceAll(/\bcompare\b/g,"compare_prefix").replaceAll("Length","Count")
        .replace('b"abc"',String.raw`b"\0\x80\xfe"`).replace('b"abd"',String.raw`b"\0\x80\xff"`);
      const renamed=run(changed);
      expect(renamed).toContain("function compare_prefix(");
      expect(renamed).toContain("transmute<Count, usize>");
      await index.writePaths(new Map([[file,ts]]));
      for(const code of [ts,renamed!]){
        await Bun.write(target,code);
        const {causes,probe,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,target],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          expect(run.stdout.toString()).toBe("");
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("aliases retain the actual standard provider and raw byte literals",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bytes-alias-"));
  try{
    const root=join(dir,"src"),out=join(dir,"out"),file=join(root,"view.rs");
    const source=String.raw`#![feature(core_intrinsics)]
use std::intrinsics::compare_bytes as cmp;
use std::mem::transmute as convert;
use std::hint::black_box as hold;
fn prefix(left: &[u8], right: &[u8], count: i64) -> i32 {
    let size = unsafe { convert::<i64, usize>(count) };
    assert!(size <= left.len() && size <= right.len());
    unsafe { cmp(left.as_ptr(), right.as_ptr(), size) }
}
fn main() {
    let a = hold(br#"foo\q"#.as_slice());
    let b = hold(b"foo\\r".as_slice());
    assert_eq!(prefix(a,b,4),0);
    assert!(prefix(a,b,5)<0);
}`;
    await Bun.write(file,source);
    const index=moduleIndex(root,out,hostCfg(),new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:["view.rs"]});
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const ts=translate(source,target,resolver);
    expect(ts).toContain("compare_bytes as cmp");
    expect(ts).toContain("transmute as convert");
    expect(ts).toContain("black_box as hold");
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const {causes,probe,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,target],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:out});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

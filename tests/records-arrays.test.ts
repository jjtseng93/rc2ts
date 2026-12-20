import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {NonZero,unwrapOption} from "../src/compat";
import {parts} from "../src/item-syntax";
import {groupEnd,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {decodeRustString} from "../src/unescape";
import {buildProbe} from "./native-audit";
import {ACCEPTED_LANG_FEATURES} from "../output/rustc_feature/src/accepted";
import {REMOVED_LANG_FEATURES} from "../output/rustc_feature/src/removed";
import {to_nonzero} from "../output/rustc_feature/src/lib.Feature.to_nonzero";

test("NonZero preserves u32 and u64 widths in the same process",()=>{
  for(const value of [0,-0,null])expect(to_nonzero(value)).toBeNull();
  expect(()=>unwrapOption(NonZero.new(0))).toThrow("None");
  for(const value of [-1,0x1_0000_0000,0.01,NaN,Infinity])
    expect(()=>NonZero.new(value)).toThrow("u32");
  for(let i=0;i<32;i++){
    const n=2**i,v=unwrapOption(to_nonzero(n));
    expect(v.get()).toBe(n);
    expect(v.trailing_zeros()).toBe(i);
    expect(unwrapOption(NonZero.new(BigInt(n))).get()).toBe(BigInt(n));
  }
  expect(to_nonzero(0xffff_ffff)?.get()).toBe(0xffff_ffff);
  expect(unwrapOption(NonZero.new(1n<<63n)).trailing_zeros()).toBe(63);
});

const root=resolve(import.meta.dir,"..");
const read=(dir:string,name:string)=>readFileSync(join(root,dir,"rustc_feature/src",name),"utf8");
function rows(name:string){
  const source=read("compiler",name+".rs");
  expect(similarity(source,read("output",name+".ts"))).toBeGreaterThanOrEqual(.6);
  const tokens=rustTokens(source),open=tokens.lastIndexOf("declare_features")+2;
  const records=parts(tokens.slice(open+1,groupEnd(tokens,open)-1));
  return records.map(row=>{
    const [group,key,version,issue,reason,pull]=parts(row.slice(1,-1));
    expect(group).toEqual([name]);
    const text=reason?.[2],raw=text&&/^r(#{0,255})"([\s\S]*)"\1$/.exec(text);
    return {name:key[0],since:JSON.parse(version[0]),
      issue:issue[0]==="None"?undefined:Number(issue[2]),
      reason:text?(raw?raw[2]:decodeRustString(text.slice(1,-1))):null,
      pull:pull?Number(pull[0]):undefined};
  });
}

test("all accepted and removed rows agree with the original Rust macro arguments in order",()=>{
  const project=read("compiler","lib.rs");
  const input=["use std::num::NonZero;","use rustc_span::Symbol;",
    project.match(/pub struct Feature \{[^}]+\}/)![0],
    project.match(/const fn to_nonzero\([\s\S]+?\n\}/)![0]];
  expect(similarity(input.join("\n"),read("output","lib.Feature.to_nonzero.ts"))).toBeGreaterThanOrEqual(.6);
  const accepted=rows("accepted"),removed=rows("removed");
  expect(ACCEPTED_LANG_FEATURES.length).toBeGreaterThan(0);
  expect(REMOVED_LANG_FEATURES.length).toBeGreaterThan(0);
  expect(ACCEPTED_LANG_FEATURES.map(({name,since,issue})=>({name,since,issue:issue?.get()})))
    .toEqual(accepted.map(({name,since,issue})=>({name,since,issue})));
  expect(REMOVED_LANG_FEATURES.map(({feature:{name,since,issue},reason,pull})=>({
    name,since,issue:issue?.get(),reason,pull:pull?.get(),
  }))).toEqual(removed);
});

test("the combined feature table consumer runs identically in JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-features-"));
  try{
    const entry="tests/records-arrays-aot.ts",jit=Bun.spawnSync([process.execPath,entry],{cwd:root});
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const aot=Bun.spawnSync([probe],{cwd:root});
    expect(aot.exitCode,aot.stderr.toString()).toBe(0);
    expect(aot.stdout.toString()).toBe(jit.stdout.toString());
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

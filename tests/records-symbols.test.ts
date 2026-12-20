import {expect,test} from "bun:test";
import {cpSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {FxHashSet,LazyLock} from "../src/compat";
import {parts} from "../src/item-syntax";
import {moduleIndex} from "../src/modules";
import {groupEnd,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {BUILTIN_ATTRIBUTES,BUILTIN_ATTRIBUTE_SET,find_gated_cfg,is_builtin_attr_name} from "../output/rustc_feature/src/builtin_attrs";
import {Features} from "../output/rustc_feature/src/unstable.Features.methods";

test("LazyLock initializes once, poisons on error, and symbol sets use exact string identity",()=>{
  let count=0;
  const lazy=LazyLock.new(()=>{count++;return FxHashSet.default();});
  expect(count).toBe(0);
  const value=lazy.force();
  expect(value.insert("果🍓")).toBe(true);
  expect(lazy.force()).toBe(value);
  expect(lazy.force().insert("果🍓")).toBe(false);
  expect(value.contains("果🍇")).toBe(false);
  expect(count).toBe(1);
  const poisoned=LazyLock.new(()=>{count++;throw Error("duplicate 🍏");});
  expect(()=>poisoned.force()).toThrow("duplicate 🍏");
  expect(()=>poisoned.force()).toThrow("poisoned");
  expect(count).toBe(2);
  const empty=LazyLock.new(()=>{count++;return undefined;});
  empty.force();empty.force();
  expect(count).toBe(3);
});

const root=resolve(import.meta.dir,"..");
const source=(name:string)=>readFileSync(join(root,"compiler/rustc_feature/src",name+".rs"),"utf8");

test("every upstream symbol and gated cfg resolves to the original, possibly shared method",()=>{
  const text=source("builtin_attrs");
  expect(similarity(text,readFileSync(join(root,"output/rustc_feature/src/builtin_attrs.ts"),"utf8"))).toBeGreaterThanOrEqual(.6);
  const tokens=rustTokens(text);
  function rows(name:string){
    const begin=tokens.indexOf("[",tokens.indexOf("=",tokens.indexOf(name)));
    return parts(tokens.slice(begin+1,groupEnd(tokens,begin)-1));
  }
  const attrs=rows("BUILTIN_ATTRIBUTES");
  expect(attrs.length).toBeGreaterThan(0);
  expect(BUILTIN_ATTRIBUTES).toEqual(attrs.map(r=>r[2]));
  expect(BUILTIN_ATTRIBUTE_SET.force()).toBe(BUILTIN_ATTRIBUTE_SET.force());
  for(const key of BUILTIN_ATTRIBUTES)expect(is_builtin_attr_name(key)).toBe(true);
  expect(is_builtin_attr_name("尚未加入🦀")).toBe(false);
  expect(find_gated_cfg("尚未加入🦀")).toBeNull();
  const gates=rows("GATED_CFGS");
  expect(gates.length).toBeGreaterThan(0);
  for(const r of gates){
    const [key,feature,method]=parts(r.slice(1,-1)).map(c=>c[2]);
    const [k,f,predicate]=find_gated_cfg(key)!;
    expect([k,f]).toEqual([key,feature]);
    expect(predicate).toBe(Features[method as keyof typeof Features]);
    expect(predicate({enabled:x=>x===feature})).toBe(true);
    expect(predicate({enabled:x=>x!==feature})).toBe(false);
  }
  const methods=[...source("unstable").matchAll(/^\s*\((?:unstable|incomplete|internal), (\w+),/gm)].map(m=>m[1]);
  expect(Object.keys(Features)).toEqual(methods);
  for(const [name,method] of Object.entries(Features)){
    const calls:string[]=[];
    expect(method({enabled:key=>{calls.push(key);return true;}})).toBe(true);
    expect(calls).toEqual([name]);
  }
});

test("symbol values use the defining module even through aliases and renamed table columns",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-symbol-table-"));
  const src=join(dir,"src"),out=join(dir,"out");
  try{
    cpSync(join(root,"compiler/rustc_macros"),join(src,"rustc_macros"),{recursive:true});
    const write=(path:string,text:string)=>Bun.write(join(src,path),text);
    await write("rustc_span/Cargo.toml",'[package]\nname="rustc_span"\nedition="2024"\n[dependencies]\nrustc_macros={path="../rustc_macros"}');
    await write("rustc_span/src/lib.rs","pub mod symbol; pub use symbol::{Symbol,sym};");
    await write("rustc_span/src/symbol.rs",`
      use rustc_macros::symbols;
      pub struct Symbol(u32);
      symbols! { Keywords {} Symbols { cat: "🐈", other: "松樹🌲", } }
      pub mod sym { pub use super::sym_generated::*; }
    `);
    await write("album/Cargo.toml",'[package]\nname="album"\nedition="2024"\n[dependencies]\nrustc_span={path="../rustc_span"}');
    await write("album/src/lib.rs","pub mod gallery;");
    const table=`use rustc_span::{Symbol as 標記, sym as icons};
      type Pair = (標記, 標記);
      pub static LABELS: &[Pair] = &[
          // 圖示🌲
          (icons::other,icons::cat), (icons::cat,icons::other),
      ];
      pub fn find(key:標記)->Option<&'static Pair>{
          LABELS.iter().find(|(entry,..)|key==*entry)
      }`;
    const file=join(src,"album/src/gallery.rs");
    await Bun.write(file,table);
    const index=moduleIndex(src,out),target=index.target(file);
    const emit=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
    const ts=emit(table);
    expect(ts).toContain("type Symbol as 標記");
    expect(ts).toContain("// 圖示🌲");
    expect(()=>emit(table.replace("icons::cat","icons::unknown"))).toThrow("unresolved symbol");
    expect(()=>emit(table.replace("key==*entry","entry==*key"))).toThrow("table lookup");
    expect(()=>emit(table.replace(",icons::cat",""))).toThrow("width");
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const {find}=await import(target);
    expect(find("松樹🌲")).toEqual(["松樹🌲","🐈"]);
    expect(find("other")).toBeNull();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("function pointers from heterogeneous cfg rows share a native call target",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cfg-aot-"));
  try{
    const entry="tests/records-symbols-aot.ts",jit=Bun.spawnSync([process.execPath,entry],{cwd:root});
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const aot=Bun.spawnSync([probe],{cwd:root});
    expect(aot.exitCode,aot.stderr.toString()).toBe(0);
    expect(aot.stdout.toString()).toBe(jit.stdout.toString());
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

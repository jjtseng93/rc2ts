import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {macroTranscribers} from "../src/macro-transcribers";
import {BugHandler,EMIT_BUG_DIAGNOSTIC,ExplicitBug,bug} from "../src/host-bug";
import {join} from "node:path";
import {collectionLibrary} from "./hash-package";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens,groupEnd} from "../src/rust";
import {translate} from "../src/translate";
import {fileSimilarity} from "../src/similarity-review";
import {queryArguments} from "../src/query-imports";
import {matchCaptures,importRules,expandImports} from "../src/macro-imports";
import {buildProbe,auditProbe} from "./native-audit";

const root=join(import.meta.dir,"..","compiler");
const rel="rustc_middle/src/query/query_api.rs",path=join(root,rel);
const api=await Bun.file(path).text();
const read=async(name:string)=>rustTokens(await Bun.file(join(root,name+".rs")).text());

async function standardLibrary(dir:string){
  const lib=await collectionLibrary(dir,`
  pub mod fmt { pub use core::fmt::{Debug, Arguments}; }
  pub mod panic {pub use core::panic::location::Location; pub fn panic_any<M>(msg:M)->!{loop{}}}
  `);
  const core=join(lib,"core/src/lib.rs");
  await Bun.write(core,await Bun.file(core).text()+`
  pub mod panic {pub mod location {pub struct Location<'a>{}}}
  pub mod fmt { pub trait Debug {} pub struct Arguments<'a>{} }
  `);
  return lib;
}

// The index yields the original token columns for every query. A repeated
// sequence of tt uses identity expansion, so retain its full spelling,
// including the joint apostrophe and identifier of a lifetime.
async function inputs(){
  const queries=await read("rustc_middle/src/queries"),producer=await read("rustc_macros/src/query"),tokens=rustTokens(api);
  const at=queries.findIndex((t,i)=>t==="rustc_queries"&&queries[i+1]==="!");
  const args=queryArguments(producer,"rustc_queries",queries.slice(at+3,groupEnd(queries,at+2)-1),["queries","non_queries"])!;
  const open=tokens.indexOf("define_query_api")+1,rules=importRules(tokens.slice(open+1,groupEnd(tokens,open)-1),true);
  const captures=matchCaptures(rules[0].pattern,args)!;
  const count=captures.get("name");
  if(!count||Array.isArray(count))throw Error("no name");
  function fragment(input:string[]){
   return input.map((v,i)=>i===0||input[i-1]==="'"||input[i-1]===".."&&v==="="?v:" "+v).join("");
  }
  const rows=count.rows.map(row=>{
   const out:Record<string,string|string[]>={};
   for(const [k,v]of row){
     if(Array.isArray(v))out[k]=fragment(v);
     else{
       const cols=v.rows.map(c=>c.get(k) as string[]);
       out[k]=k==="attr"?cols.map(fragment):fragment(cols.flat());
     }
   }
   return out;
  });
  const ignored=captures.get("_");
  if(!ignored||Array.isArray(ignored))throw Error("missing non-queries");
  const rest=ignored.rows.map(m=>fragment(m.get("_") as string[]));
  const expected=expandImports(rules,args)!;
  return {rows,rest,expected};
}

test("nested fragment expansion validates repetition depth, labels, literal arms and quoting",()=>{
  const src=`macro_rules! key {
    (Special) => { $crate::Wrapper<Special> };
    ($T:ty) => { $T };
  }
  macro_rules! emit {
    (items { $( $(#[$attr:meta])* fn $name:ident($($args:tt)*) -> $ret:ty; )* } skip { $($_:tt)* }) => {
      $( $(#[$attr])* fn $name($($args)*) -> $ret { $crate::body("\u0060\u0024{no()}") } )*
    };
  }`;
  const js=macroTranscribers(src,rustTokens(src));
  expect(js).toBeDefined();
  const note=src.replace("Wrapper<Special>","Wrapper<Special> // 🙂\u2028throw Error()\u2029漢字\n");
  const commented=macroTranscribers(note,rustTokens(note));
  expect(commented).toContain("// 🙂\u2028//throw Error()\u2029//漢字");
  const entry=js+`
console.log(key("Special","named"),key("Other","named"));
console.log(emit([{name:"hello",attr:["inline","cold"],args:"n: &'a str",ret:"usize"}],[],"named"));
console.log(emit([],[],"named"));
`;
  const run=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(entry)});
  expect(run.exitCode,run.stderr.toString()).toBe(0);
  expect(rustTokens(run.stdout.toString())).toEqual(rustTokens(
    "named::Wrapper<Special> Other #[inline] #[cold] fn hello(n:&'a str)->usize{named::body(\"\u0060\u0024{no()}\")}"));
  for(const bad of [
    src.replace("$($args)*","$args"),
    src.replace("$($args)*","$($args)+"),
    src.replace("$(#[$attr])*","$($attr)*"),
    src.replace("fn $name($($args)*)","fn $missing($($args)*)"),
    src.replace("$ret:ty","$name:ty"),
    src.replace("skip { $($_:tt)* }","items { $($_:tt)* }"),
    src.replace("$ret:ty","$ret:unknown"),
    src.replace("$($args:tt)*","$($args:expr)*"),
    src.replace("($T:ty)","($T:expr)"),
    src.replace("($T:ty)","(Special) => { X }; ($T:ty)"),
    src.replace("Wrapper<Special>","Wrapper<$T>"),
    src.replace("skip { $($_:tt)* }","skip { $($other:ident)* }").replace("$crate::body","$other::body"),
    src+"pub(crate) use missing;",
  ])expect(macroTranscribers(bad,rustTokens(bad)),bad).toBeUndefined();
});

test("the diagnostic callback controls lazy formatting and restores its predecessor",()=>{
  const calls:string[]=[];
  const key={debug(){calls.push("debug");return "K";}};
  const prev=EMIT_BUG_DIAGNOSTIC.swap(new BugHandler((span,args,at)=>{
    calls.push(at.file+":"+at.line+":"+at.column);
    expect(span).toBeNull();
    return true;
  }));
  try{
    let caught:unknown;
    try{bug("{key:?}",[key],"x.rs",4,17);}catch(err){caught=err;}
    expect(caught).toBeInstanceOf(ExplicitBug);
    expect(calls).toEqual(["x.rs:4:17"]);
  }finally{EMIT_BUG_DIAGNOSTIC.swap(prev);}
  expect(()=>bug("{key:?} {key:?}",[key],"x.rs",4,17)).toThrow("K K");
  expect(calls).toEqual(["x.rs:4:17","debug","debug"]);
});

test("all compiler query callback rows produce the indexed tokens and verified bug paths in JIT and AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-nested-macro-"));
  try{
    const lib=await standardLibrary(dir),{rows,rest,expected}=await inputs();
    expect(rows.length).toBeGreaterThan(300);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const idx=moduleIndex(root,out,hostCfg(arch,"linux"),new Map(),lib);
      const target=idx.target(path),resolver=idx.resolver(path,target,()=>undefined,true);
      const ts=translate(api,target,resolver);
      const grade=fileSimilarity(rel,api,ts);
      expect(grade.rawScore).toBeGreaterThanOrEqual(.6);
      expect(grade.score).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('from "@rc2ts/bug"');
      expect(ts).toContain("queries.reduce(");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[path,ts]]));
      const config=join(out,"tsconfig.json");
      const entry=join(out,"main.ts");
      const body=`import {define_query_api,maybe_into_query_key,default_query,default_extern_query} from "./rustc_middle/src/query/query_api";
      import {EMIT_BUG_DIAGNOSTIC,ExplicitBug,BugHandler} from "@rc2ts/bug";
      const rows:Parameters<typeof define_query_api>[0]=${JSON.stringify(rows)};
      const rest:readonly string[]=${JSON.stringify(rest)};
      const queries=define_query_api(rows,rest,"crate");
      console.log(maybe_into_query_key("DefId","crate").trim());
      console.log(maybe_into_query_key("LocalDefId","crate").trim());
      console.log(maybe_into_query_key("Vec<u8>","crate").trim());
      try{default_query("probe","key")}catch(e){console.log(JSON.stringify(String(e)));}
      const prev=EMIT_BUG_DIAGNOSTIC.swap(new BugHandler((span,format,at)=>{
       console.log(span,at.file,at.line,at.column,format());return true;
      }));
      try{default_extern_query("other","key")}catch(e){console.log(e instanceof ExplicitBug);}
      EMIT_BUG_DIAGNOSTIC.swap(prev);
      console.log(queries);
      `;
      await Bun.write(entry,body);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const build=buildProbe(dir,entry,config);
      expect(build.causes,build.log).toBe(0);
      for(const cmd of [[process.execPath,entry],[build.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out,maxBuffer:16000000});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        const output=run.stdout.toString().split("\n");
        expect(output.slice(0,3)).toEqual([
          "impl crate::query::IntoQueryKey<DefId>",
          "impl crate::query::IntoQueryKey<LocalDefId>",
          "Vec<u8>",
        ]);
        expect(JSON.parse(output[3])).toContain('tcx.probe("key")');
        expect(JSON.parse(output[3])).toContain("probe was likely never assigned to a provider function.");
        const line=api.slice(0,api.lastIndexOf("bug!(")).split("\n").length;
        expect(output[4]).toStartWith("null "+rel+" "+line+' 5 `tcx.other("key")`');
        expect(output[5]).toBe("true");
        const result=output.slice(6).join("\n");
        expect(result).not.toContain("' tcx");
        const actual=rustTokens(result);
        expect(actual.length).toBe(expected.length);
        expect(actual.findIndex((t,i)=>t!==expected[i])).toBe(-1);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("the compiler diagnostic hook cannot be replaced or read in another isolate",async()=>{
  const code=`import {EMIT_BUG_DIAGNOSTIC,BugHandler,bug} from ${JSON.stringify(join(import.meta.dir,"../src/host-bug.ts"))};
    const errors=[];
    try{EMIT_BUG_DIAGNOSTIC.swap(new BugHandler())}catch(e){errors.push(String(e))}
    try{bug("message",[],"sample.rs",1,1)}catch(e){errors.push(String(e))}
    postMessage(errors);`;
  const url=URL.createObjectURL(new Blob([code],{type:"text/javascript"}));
  const worker=new Worker(url);
  try{
    const errors=await new Promise<string[]>((resolve,reject)=>{
      worker.onmessage=e=>resolve(e.data);
      worker.onerror=e=>reject(e);
    });
    expect(errors).toHaveLength(2);
    for(const error of errors)expect(error).toContain("function pointers cannot be shared between workers");
  }finally{worker.terminate();URL.revokeObjectURL(url);}
});

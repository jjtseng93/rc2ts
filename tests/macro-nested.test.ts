import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {macroTranscribers} from "../src/macro-transcribers";
import {AtomicRef,Location,Span,format_args} from "../src/host-bug";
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
const provider=join(root,"rustc_span/src/macros.rs"),declarations=await Bun.file(provider).text();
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

test("public token-tree transcribers preserve Rust fragments without substitution in quoted text",()=>{
  const src=`pub macro forward {
    () => (fallback!("empty")),
    ($($t:tt)+) => ($crate::logging::trace!($($t)+)),
  }
  pub macro with_value($value:expr,$($body:tt)+){
    $crate::run(Some($value), $($body)+, "$value \u0060\u0024{no()}")
  }`;
  expect(translate("/// keep \u2028throw Error()\u2029ok\n"+src)).toContain("/// keep \u2028//throw Error()\u2029//ok");
  const entry=translate(src)+`
console.log(forward("crate"));
console.log(forward("crate","left, right"));
console.log(with_value("root","a + b","&'a str"));
`;
  const run=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(entry)});
  expect(run.exitCode,run.stderr.toString()).toBe(0);
  expect(rustTokens(run.stdout.toString())).toEqual(rustTokens(
    'fallback!("empty") crate::logging::trace!(left, right) root::run(Some(a + b), &\'a str, "$value \u0060\u0024{no()}")'));
  for(const bad of [
    src.replace("$($t:tt)+","$($t:tt)*"),
    src.replace("$($t)+","$($other)+"),
    src.replace("$($t)+","$($t),+"),
    src.replace("Some($value)","$value.field"),
    src.replace("() =>","(x) =>"),
    src.replace("$value:expr","$value:ty"),
    src.replace("with_value","forward"),
    src+" pub macro invalid(){}",
  ])expect(()=>translate(bad),bad).toThrow();
});

test("a saved function pointer keeps lazy arguments, span bits and the original call site",()=>{
  const calls:string[]=[];
  const key={debug(){calls.push("debug");return "K";}};
  const source=Location.caller("x.rs",4,17),span=new Span((1n<<64n)-1n);
  const arg=format_args("{key:?} {key:?}",[key]);
  const hook=AtomicRef.new((_span:Span|null,_format:()=>string,_site:Location):boolean=>false);
  const prev=hook.swap(AtomicRef.callback((value,args,location)=>{
    calls.push(location.file()+":"+location.line()+":"+location.column());
    expect(value?.bits).toBe(span.bits);
    return true;
  }));
  expect(hook.invoke(span,arg,source)).toBeTrue();
  expect(calls).toEqual(["x.rs:4:17"]);
  hook.swap(prev);
  expect(hook.invoke(null,arg,source)).toBeFalse();
  expect(arg()).toBe("K K");
  expect(calls).toEqual(["x.rs:4:17","debug","debug"]);
  expect(()=>new Span(1n<<64n)).toThrow();
  expect(()=>new Span(-1n)).toThrow();
});

test("all compiler query callback rows produce the indexed tokens and verified bug paths in JIT and AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-nested-macro-"));
  try{
    const lib=await standardLibrary(dir),{rows,rest,expected}=await inputs();
    expect(rows.length).toBeGreaterThan(300);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const idx=moduleIndex(root,out,hostCfg(arch,"linux"),new Map(),lib);
      const spec=idx.target(provider),target=idx.target(path);
      const concrete=(src:string)=>translate(src,spec,idx.resolver(provider,spec,()=>undefined,true));
      const code=concrete(declarations);
      const gradeProvider=fileSimilarity("rustc_span/src/macros.rs",declarations,code);
      expect(gradeProvider.rawScore).toBeGreaterThanOrEqual(.6);
      expect(gradeProvider.score).toBeGreaterThanOrEqual(.6);
      expect(code).toContain("export function bug_impl(");
      expect(code).toContain("EMIT_BUG_DIAGNOSTIC.invoke(");
      expect(code).toContain("return false;");
      await Bun.write(spec,code);
      for(const bad of [
        declarations.replace("(*EMIT_BUG_DIAGNOSTIC)","default_emit_bug_diagnostic"),
        declarations.replace("panic_any(ExplicitBug)","panic_any(args)"),
        declarations.replace("$($arg:tt)+","$($arg:expr)+"),
        declarations.replace("AtomicRef::new","AtomicRef::default"),
        declarations.replace("(*EMIT_BUG_DIAGNOSTIC)(span, args, location)","(*EMIT_BUG_DIAGNOSTIC)(None, args, location)"),
        declarations+"pub static EXTRA:usize=0;",
      ])expect(()=>concrete(bad)).toThrow();
      const scope=(dependency?:string)=>idx.resolver(path,target,dep=>dep===provider?dependency:undefined,true);
      for(const bad of [undefined,"export function bug_impl():never{throw Error()}",code.replace("return false;","return true;")])
        expect(()=>translate(api,target,scope(bad))).toThrow();
      const resolver=scope(code);
      const ts=translate(api,target,resolver);
      const grade=fileSimilarity(rel,api,ts);
      expect(grade.rawScore).toBeGreaterThanOrEqual(.6);
      expect(grade.score).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('import { bugs } from "@rc2ts/bug"');
      expect(ts).toContain('const { bug } = bugs(bug_impl, '+JSON.stringify(rel)+');');
      expect(ts).toContain("queries.reduce(");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[provider,code],[path,ts]]));
      const config=join(out,"tsconfig.json");
      const entry=join(out,"main.ts");
      const body=`import {define_query_api,maybe_into_query_key,default_query,default_extern_query} from "./rustc_middle/src/query/query_api";
      import {EMIT_BUG_DIAGNOSTIC,ExplicitBug,bug,span_bug,bug_impl} from "rustc_span/macros";
      import {AtomicRef,Span,format_args,Location} from "@rc2ts/bug";
      const rows:Parameters<typeof define_query_api>[0]=${JSON.stringify(rows)};
      const rest:readonly string[]=${JSON.stringify(rest)};
      const queries=define_query_api(rows,rest,"crate");
      console.log(maybe_into_query_key("DefId","crate").trim());
      console.log(maybe_into_query_key("LocalDefId","crate").trim());
      console.log(maybe_into_query_key("Vec<u8>","crate").trim());
      try{default_query("probe","key")}catch(e){console.log(JSON.stringify(String(e)));}
      const prev=EMIT_BUG_DIAGNOSTIC.swap(AtomicRef.callback((span,format,at)=>{
        console.log(span===null?null:span.bits,at.file(),at.line(),at.column(),format());return true;
      }));
      try{default_extern_query("other","key")}catch(e){console.log(e instanceof ExplicitBug);}
      try{bug_impl(new Span(23n),format_args("failed {n}",[7]),Location.caller("src/lib.rs",10,3));}
      catch(e){console.log(e instanceof ExplicitBug);}
      EMIT_BUG_DIAGNOSTIC.swap(prev);
      try{bug_impl(null,format_args("restored",[]),Location.caller("restore.rs",2,1));}
      catch(e){console.log(String(e));}
      console.log(JSON.stringify([bug("crate"),bug("crate",'"error"'),span_bug("crate","sp",'"error"')]));
      console.log(queries);
      `;
      await Bun.write(entry,body);
      const module=auditProbe(dir,spec,config);
      expect(module.causes,module.log).toBe(0);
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
        expect(output[6]).toBe("23n src/lib.rs 10 3 failed 7");
        expect(output[7]).toBe("true");
        expect(output[8]).toBe("restored");
        const quoted:string[]=JSON.parse(output[9]);
        expect(quoted.map(s=>rustTokens(s))).toEqual([
          rustTokens('bug!("impossible case reached")'),
          rustTokens('crate::macros::bug_impl(None, std::format_args!("error"), Location::caller())'),
          rustTokens('crate::macros::bug_impl(Some(sp), std::format_args!("error"), Location::caller())'),
        ]);
        const result=output.slice(10).join("\n");
        expect(result).not.toContain("' tcx");
        const actual=rustTokens(result);
        expect(actual.length).toBe(expected.length);
        expect(actual.findIndex((t,i)=>t!==expected[i])).toBe(-1);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("the compiler diagnostic hook cannot be replaced or read in another isolate",async()=>{
  const code=`import {AtomicRef,Location} from ${JSON.stringify(join(import.meta.dir,"../src/host-bug.ts"))};
    const errors=[];
    const hook=AtomicRef.new(()=>false);
    try{hook.swap(AtomicRef.callback(()=>true))}catch(e){errors.push(String(e))}
    try{hook.invoke(null,()=>"message",Location.caller("sample.rs",1,1))}catch(e){errors.push(String(e))}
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

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,relative} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {inputModule} from "../src/input-module";
import {instrument,onSpan} from "../src/flow";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler");
const file=join(root,"rustc_next_trait_solver/src/solve/project_goals/anon_const.rs");
const read=(p:string)=>readFileSync(p,"utf8");

test("the solver method requires the bound, associated projection, query signature and trace attribute",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-"));
  try{
    // The test sources supply macro identity through the dependency graph.
    // No procedural macro or package build script is executed.
    const t=join(dir,"tracing"),p=join(dir,"attr"),out=join(dir,"out");
    await Bun.write(join(t,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n[dependencies]\ntracing-attributes="0.1"\n');
    await Bun.write(join(t,"src/lib.rs"),'pub use tracing_attributes::instrument;');
    await Bun.write(join(p,"Cargo.toml"),'[package]\nname="tracing-attributes"\nversion="0.1.0"\nedition="2021"\n[lib]\nproc-macro=true\n');
    await Bun.write(join(p,"src/lib.rs"),'#[proc_macro_attribute] pub fn instrument(_attr: TokenStream, item: TokenStream) -> TokenStream { item }');
    const index=moduleIndex(root,out,undefined,undefined,undefined,[t,p]);
    const entry=index.target(file),r=index.resolver(file,entry,()=>undefined,true);
    const source=read(file),run=(text:string)=>inputModule(rustTokens(text,true),r.recordIndex!);
    const ts=translate(source,entry,r);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain('import { self as ty, Interner } from "rustc_type_ir"');
    expect(ts).toContain("self.evaluate_const(");
    expect(read(join(import.meta.dir,"../output",relative(out,entry)))).toEndWith(ts);
    await index.writePaths(new Map([[file,ts]]));
    const api=read(join(out,"rustc_next_trait_solver/src/solve/eval_ctxt/mod.EvalCtxt.input.d.ts"));
    expect(api).toContain('= D["Interner"]');
    expect(api).toContain('expected_term: I["Term"]');
    const alias=run(source.replaceAll("normalize_anon_const","expand_value").replaceAll("alias_const","value")
      .replaceAll(/\bgoal\b/g,"query"));
    expect(alias).toContain('expand_value: instrument("expand_value", "query"');
    expect(alias).toContain("query.predicate.projection_term.expect_ct()");
    expect(alias).toContain("ty.ProjectionClause<I>");
    expect(run(source.replaceAll(/\bty\b/g,"terms"))).toBeUndefined();
    for(const [from,to] of [
      ["Interner = I","Term = I"],["Interner = I","Interner = D"],["I: Interner,",""],
      ["&mut self","&self"],["level = \"trace\"","level = \"error\""],["skip(self)","skip(goal)"],
      ["ty::ProjectionClause<I>","ty::ProjectionClause<D>"],["goal.predicate.term,","goal.param_env,"],
      ["goal.param_env,","goal.predicate.term,"],["goal.param_env,",""],
      ["expect_ct()","expect_ct(goal)"],["expect_ct()","expect_ty()"],["expect_ct()","unregistered()"],
      ["goal.predicate.projection_term","goal.projection_term"],["evaluate_const(","unknown("],
      ["let alias_const","unhandled(); let alias_const"],["QueryResultOrRerunNonErased<I>","QueryResultOrRerunNonErased<D>"],
    ]){
      expect(source).toContain(from);
      expect(run(source.replace(from,to)),to).toBeUndefined();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("a free function and an out-of-line inherent method use the same argument and visibility checks",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-shapes-"));
  try{
    const src=join(dir,"compiler"),out=join(dir,"out"),crate=join(src,"fruit"),base=join(crate,"src");
    await Bun.write(join(crate,"Cargo.toml"),'[package]\nname="fruit"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(base,"lib.rs"),"pub mod extract; pub mod extension; mod data; pub use data::{Packet,View};");
    await Bun.write(join(base,"data.rs"),`pub struct Packet<Value>{ pub data:Value, pub count:usize }
pub struct View<T>{ pub item:T }
impl<T> View<T>{
    pub fn set(&mut self, input:T)->T { std::mem::replace(&mut self.item,input) }
    fn hidden(&mut self, input:T)->T { input }
}`);
    const get="use crate::{Packet, View};\n";
    const extract=get+`pub fn extract<A>(v:&mut View<A>,item:Packet<A>)->A{
        let next=item.data;
        v.set(next)
    }`;
    const extend=get+`impl<A> View<A>{
      pub fn update(&mut self, item:Packet<A>)->A { self.set(item.data) }
    }`;
    const items=[["extract",extract],["extension",extend]];
    for(const [n,rs] of items)await Bun.write(join(base,n+".rs"),rs);
    const index=moduleIndex(src,out),outputs=new Map<string,string>();
    for(const [name,rs] of items){
      const target=join(base,name+".rs"),entry=index.target(target),r=index.resolver(target,entry,()=>undefined,true);
      const run=(text:string)=>inputModule(rustTokens(text,true),r.recordIndex!);
      const ts=run(rs)!;
      expect(ts).toContain(name==="extract"?"return v.set(next);":"return self.set(item.data);");
      for(const [from,to] of [["item.data","item.count"],["&mut ","&"],[".set(",".absent("],[".set(",".hidden("],[".set(",".set(item.data,"]]){
        expect(run(rs.replace(from,to)),to).toBeUndefined();
      }
      await Bun.write(entry,ts);
      outputs.set(target,ts);
    }
    await index.writePaths(outputs);
    const code=`import {impl} from "./fruit/src/extension";
import {extract} from "./fruit/src/extract";
const cx={item:"桃",set(input:string){const old=this.item;this.item=input;return old;}};
const packet={data:"李"},second={data:"🌿"};
console.log(extract(cx,packet),impl<string>(cx).update(second),cx.item);`;
    const entry=join(out,"check.ts");
    await Bun.write(entry,code);
    const {probe,causes,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("桃 李 🌿\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("a trace span emits the requested parameter, omits self and records only successful returns",()=>{
  const events:string[]=[],stop=onSpan(e=>events.push([e.name,e.field,e.value].join("/")));
  const fn=instrument("f","x",(x:string)=>{if(x==="fail")throw Error(x);return x+"!";});
  try{
    expect(fn("🦀")).toBe("🦀!");
    expect(()=>fn("fail")).toThrow("fail");
  }finally{stop();}
  expect(fn("ok")).toBe("ok!");
  expect(events).toEqual(["f/x/🦀","f/return/🦀!","f/x/fail"]);
});

test("an associated default reaches a borrowed solver and returns the identical result under JIT and AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-query-"));
  try{
    const entry=join(import.meta.dir,"records-inputs-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("true AB\nnormalize_anon_const goal arg\nnormalize_anon_const return ret\ntrue ABAB\ntrue ABABAB\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

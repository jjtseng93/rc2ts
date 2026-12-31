import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

test("tuple forwarding checks the trait, vector item and expanded method, including local macro order",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tuple-forward-"));
  try{
    const src=join(dir,"src"),out=join(dir,"out"),lib=join(dir,"library"),file=join(src,"app/src/report.rs");
    const manifest=(name:string)=>'[package]\nname="'+name+'"\nedition="2024"\n';
    await Bun.write(join(src,"app/Cargo.toml"),manifest("app"));
    await Bun.write(join(lib,"alloc/Cargo.toml"),manifest("alloc"));
    await Bun.write(join(lib,"alloc/src/lib.rs"),"pub mod vec {pub struct Vec<T>(T);}");
    await Bun.write(join(lib,"std/Cargo.toml"),manifest("std")+'[dependencies]\nalloc={path="../alloc"}\n');
    await Bun.write(join(lib,"std/src/lib.rs"),"pub mod prelude {pub mod rust_2024 {pub use alloc::vec::Vec;}}");
    const wrapper='macro_rules! forward { ($($t:tt)*) => { $($t)* }; }';
    const source=[
      "pub mod report;",
      "pub struct Area(u32);",
      "pub struct Sink<'a>(&'a str);",
      "pub trait Describe { fn report(self, sink: &mut Sink<'_>); }",
      wrapper,
      "impl<'a> Sink<'a> { forward! {",
      "   pub fn highlight(&mut self, areas: impl IntoIterator<Item=Area>, text: &str) -> &mut Self { self }",
      "} }",
    ].join("\n");
    const rs=[
      "use crate::{Describe, Sink as Writer, Area as Range};",
      "pub struct Other { pub r#unsafe: Range }",
      "pub struct Batch(pub Vec<Range>);",
      "impl Describe for Batch {",
      "    fn report(self, out: &mut Writer<'_>) {",
      "        // 傳入原始文字",
      '        out.highlight(self.0, "範圍📍");',
      "    }",
      "}",
    ].join("\n");
    async function build(text=rs,parent=source,execute=false){
      await Bun.write(file,text);
      await Bun.write(join(src,"app/src/lib.rs"),parent);
      const idx=moduleIndex(src,out,undefined,undefined,lib),dest=idx.target(file);
      const ts=translate(text,dest,idx.resolver(file,dest,()=>undefined,true));
      if(execute){
        await Bun.write(dest,ts);
        await idx.writePaths(new Map([[file,ts]]));
        const main=join(out,"main.js"),cfg=join(out,"tsconfig.json");
        await Bun.write(main,`import {Batch} from "./app/src/report";
class Sink {
    highlight(values,text) {
        console.log(values.next(),values.next(),text,values.next()===null);
        return this;
    }
}
new Batch([6,9]).report(new Sink());`);
        const audit=auditProbe(dir,dest,cfg),native=buildProbe(dir,main,cfg);
        expect(audit.causes,audit.log).toBe(0);
        expect(native.causes,native.log).toBe(0);
        for(const cmd of [[process.execPath,main],[native.probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode).not.toBe(0);
          expect(run.stderr.toString()).toContain("explicit panic");
          expect(run.stdout.toString()).toBe("6 9 範圍📍 true\n");
        }
      }
      return ts;
    }
    const ts=await build();
    expect(ts).toContain("unsafe: Range");
    expect(ts).toContain("constructor(public v0: Vec<Range>)");
    expect(ts).toContain("out: Writer & { highlight(areas: Vec<Range>, text: string): Writer }");
    expect(ts).toContain("// 傳入原始文字");
    expect(ts).toContain('out.highlight(self.v0, "範圍📍");');
    expect(await build(rs,source.replace("forward! {","").slice(0,-1))).toContain("out.highlight");
    for(const text of [
      rs.replace("use crate","pub use crate"),rs.replace("r#unsafe","r#self"),rs.replace("self.0","self.1"),rs.replace("out.highlight","self.highlight"),
      rs.replace("fn report","fn unknown"),rs.replace("highlight","unknown"),rs.replace("&mut","&"),
      rs.replace("範圍📍\");","範圍📍\"); unknown!();"),rs.replace("Range }","Range, pub unsafe: Range }"),
    ])await expect(build(text)).rejects.toThrow(SyntaxError);
    for(const parent of [
      source.replace("Item=Area","Item=Sink"),source.replace("impl IntoIterator","impl Into"),
      source.replace("sink: &mut","sink: &"),source.replace("&mut self","&self"),
      source.replace("pub fn highlight","pub fn another"),source.replace("text: &str","text: bool"),
      source.replace(wrapper,"")+"\n"+wrapper,source.replace("=> { $($t)* }","=> { }"),
    ])await expect(build(rs,parent)).rejects.toThrow(SyntaxError);
    // Descendants can use a parent's private methods. A second statement
    // needs the general body translator to retain the panic after the call.
    const privateParent=source.replace("pub fn highlight","fn highlight");
    expect(await build(rs,privateParent)).toContain("out.highlight(IntoIterator.from(this._0)");
    const extended=rs.replace("範圍📍\");","範圍📍\"); panic!();");
    expect(await build(extended)).toContain('panic("explicit panic")');
    await build(extended,privateParent,true);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("diagnostic tuple forwards the same spans once and preserves its empty label",()=>{
  const root=resolve(import.meta.dir,".."),path="rustc_ast_passes/src/diagnostics";
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-forward-"));
  try{
    const read=(f:string)=>readFileSync(join(root,f),"utf8"),file="output/"+path+".ts";
    expect(similarity(read("compiler/"+path+".rs"),read(file))).toBeGreaterThanOrEqual(.6);
    const direct=auditProbe(dir,file);
    expect(direct.causes,direct.log).toBe(0);
    const entry="tests/tuple-trait-forward-aot.ts";
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe('true 2 ""\n');
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

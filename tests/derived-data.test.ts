import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"..");
const read=(path:string)=>readFileSync(join(root,path),"utf8");

test("generic Rust data preserve bound slots, qualified projections, nested constructors and Eq requirements",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-derived-"));
  try{
    const base="output/rustc_type_ir/src/";
    for(const name of ["pattern","solve/inspect","ty/alias"]){
      const rs=read("compiler/rustc_type_ir/src/"+name+".rs"),path=base+name+".ts",ts=read(path);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("derive_where");
      expect(new Bun.Transpiler({loader:"ts",trimUnusedImports:true}).transformSync(ts)).not.toContain("import ");
      const direct=auditProbe(dir,path);
      expect(direct.causes,direct.log).toBe(0);
    }
    expect(read(base+"pattern.ts")).toContain('Or(v1: I["PatList"])');
    expect(read(base+"@pattern.d.ts")).toContain("readonly PatList: unknown;");
    const inspect=read(base+"solve/inspect.ts");
    expect(inspect).toContain("Eq<State<I, T>, Eq<T>>");
    expect(inspect).toContain("steps: Vec<Variant<ProbeStep<I>>>");
    expect(inspect).toContain("/// A self-contained computation");
    const alias=read(base+"ty/alias.ts");
    expect(alias).toContain('As<I, Interner>["OpaqueTyId"]');
    expect(alias).toContain("readonly [_use_alias_new_instead]: void");
    expect(alias).toContain("// #[type_foldable(identity)]");
    expect(alias).toContain("K extends Copy");
    const entry=join(import.meta.dir,"derived-data-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("true true 🍊松 2\n📚 13 true true\ntrue true 1 3\n17 🍂 true");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("renamed data and trait slots use their indexed owner, including the derive_where helper",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-derived-"));
  try{
    const input=join(dir,"src"),out=join(dir,"out"),file=join(input,"app/src/tree.rs");
    const external=join(dir,"dependency");
    await Bun.write(join(external,"Cargo.toml"),'[package]\nname="derive-where"\nversion="1.7.0"\nedition="2024"\n[lib]\nproc-macro=true');
    const registry=join(external,"src/lib.rs");
    const attr='#[proc_macro_attribute] pub fn derive_where(args: TokenStream, item: TokenStream) -> TokenStream { item }\n';
    await Bun.write(registry,attr+'#[proc_macro_derive(DeriveWhere, attributes(derive_where))] pub fn expand(input: TokenStream) -> TokenStream { input }');
    await Bun.write(join(input,"app/Cargo.toml"),'[package]\nname="app"\nedition="2024"\n[dependencies]\nderive-where="1"');
    await Bun.write(join(input,"app/src/lib.rs"),"pub mod tree; pub trait Forest { type Tree; type Branch<T>; }");
    const rs=[
      "use derive_where::derive_where as marked;",
      "use crate::Forest as Arena;",
      "/// 樹狀資料 🌲",
      "#[marked(Clone, PartialEq; Q: Arena)]",
      "pub enum Woodland<Q: Arena> { Pair(Q::Tree,Q::Tree), Single { value: Q::Tree }, Leaf, }",
      "impl<Q: Arena> Eq for Woodland<Q> {}",
    ].join("\n");
    async function build(text:string){
      await Bun.write(file,text);
      const idx=moduleIndex(input,out,undefined,undefined,undefined,[external]);
      const target=idx.target(file);
      const ts=translate(text,target,idx.resolver(file,target,()=>undefined,true));
      await idx.writePaths(new Map([[file,ts]]));
      return ts;
    }
    const actual=await build(rs);
    expect(actual).toContain("/// 樹狀資料 🌲");
    expect(actual).toContain('Pair(...v0: [Q["Tree"], Q["Tree"]])');
    expect(actual).toContain("readonly Leaf = 2;");
    const types=await Bun.file(join(out,"app/src/@tree.d.ts")).text();
    expect(types).toContain("export interface Arena");
    expect(types).toContain("readonly Tree: unknown;");
    expect(types).not.toContain("readonly Branch:");
    for(const text of [
      rs.replace("Q::Tree","Q::Other"),rs.replace("Q::Tree","Q::Branch"),
      rs.replace("Clone, PartialEq","Unknown, PartialEq"),rs.replace("Q: Arena)]","Q: Forest)]"),
      rs.replace("Leaf,","Leaf = 5,"),rs.replace(" {}"," { fn extra() {} }"),
      rs.replace("Single {","Single { #[other]"),
    ])await expect(build(text)).rejects.toThrow();
    await Bun.write(registry,attr);
    await expect(build(rs)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

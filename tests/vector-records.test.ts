import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {Vec,usize} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),dir="rustc_pattern_analysis/src";
const read=(path:string)=>readFileSync(resolve(root,path),"utf8");
const diagnostics=dir+"/diagnostics";

test("checked vector views preserve None, lazy mapping and saturating subtraction",()=>{
  const slice=Vec.as_slice(["😀","漢字"]);
  expect(slice.len()).toBe(2);
  expect(slice.get(1).unwrap()).toBe("漢字");
  let calls=0;
  const stringify=(s:string)=>{calls++;return s+"!";};
  expect(slice.get(2).map(stringify).unwrap_or_default()).toBe("");
  expect(calls).toBe(0);
  expect(slice.get(0).map(stringify).unwrap_or_default()).toBe("😀!");
  expect(calls).toBe(1);
  expect(()=>slice.get(2).unwrap()).toThrow("None");
  expect(()=>slice.get(-1)).toThrow(RangeError);
  expect(()=>slice.get(2.5)).toThrow(RangeError);
  expect(()=>Vec.as_slice(Array<string>(1)).get(0)).toThrow(TypeError);
  expect(usize.saturating_sub(2,3)).toBe(0);
  expect(usize.saturating_sub(3,3)).toBe(0);
  expect(usize.saturating_sub(5,3)).toBe(2);
  expect(()=>usize.saturating_sub(-1,3)).toThrow(RangeError);
  expect(()=>usize.saturating_sub(2**53,3)).toThrow(RangeError);
});

test("a lifetime-constrained factory calls only verified shared input methods",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-vec-"));
  const src=join(tmp,"app"),lib=join(tmp,"sys"),out=join(tmp,"output");
  const manifest=(name:string)=>'[package]\nname="'+name+'"\nversion="0.1.0"\nedition="2024"\n';
  const file=join(src,"src/summary.rs"),provider=join(src,"src/context.rs");
  const record=`pub struct Element<'a, 'b>(pub &'a str,pub &'b str);
pub type Item<'a, 'b> = Element<'a, 'b>;
pub struct Printer<'a, 'b: 'a> { pub prefix: &'a &'b str }
impl<'a, 'b: 'a> Printer<'a, 'b> {
    pub fn show(&self, item: &Item<'a, 'b>) -> String { item.0.to_owned() }
}`;
  const rs=`use crate::context::{Printer, Item};
pub struct Summary {
    pub count: usize, pub first: String, pub other: String, pub rest: usize,
}
impl Summary {
    pub fn new<'s, 't>(printer: &Printer<'s, 't>, values: Vec<Item<'s, 't>>) -> Self where 't: 's {
        let first = printer.show(values.get(0).unwrap());
        Self {
            count: values.len(), first,
            // 保留註解 🐾
            other: values.get(1).map(|x| printer.show(x)).unwrap_or_default(),
            rest: values.len().saturating_sub(2),
        }
    }
}`;
  try{
    await Bun.write(join(src,"Cargo.toml"),manifest("app"));
    await Bun.write(join(src,"src/lib.rs"),"mod context; mod summary;");
    await Bun.write(join(lib,"alloc/Cargo.toml"),manifest("alloc"));
    await Bun.write(join(lib,"alloc/src/lib.rs"),"pub mod vec {pub struct Vec<T>(T);} pub mod string {pub struct String;}");
    await Bun.write(join(lib,"std/Cargo.toml"),manifest("std")+'[dependencies]\nalloc={path="../alloc"}\n');
    await Bun.write(join(lib,"std/src/lib.rs"),"pub mod prelude {pub mod rust_2024 {pub use alloc::vec::Vec;pub use alloc::string::String;}}");
    async function emit(body=rs,source=record){
      await Bun.write(file,body);
      await Bun.write(provider,source);
      const index=moduleIndex(src,out,undefined,undefined,lib);
      const target=index.target(file);
      return translate(body,target,index.resolver(file,target,()=>undefined,true));
    }
    const ts=await emit();
    expect(ts).toContain("static new<$s, $t extends $s>");
    expect(ts).toContain("values.get(0).unwrap()");
    expect(ts).toContain("// 保留註解 🐾");
    expect(ts).toContain("usize.saturating_sub(values.len(), 2)");
    const aliases=await emit(rs.replace("Printer, Item","Printer as Context, Item as Part")
      .replace("&Printer<","&Context<").replace("Vec<Item<","Vec<Part<"));
    expect(aliases).toContain("import type { Printer as Context, Item as Part }");
    expect(aliases).toContain("(x: Part<$s, $t>) => printer.show(x)");
    await expect(emit(rs.replace("where 't: 's",""))).rejects.toThrow("missing lifetime bound");
    await expect(emit(rs.replace("where 't: 's","where 't: 'missing"))).rejects.toThrow("lifetime bound");
    await expect(emit(rs.replace("where 't: 's","where 't: 's, 's: 't"))).rejects.toThrow("cyclic lifetime");
    await expect(emit(rs.replace("Item<'s, 't>","Item<'t, 's>"))).rejects.toThrow();
    await expect(emit(rs.replace("values.get(0)","values.get(-1)"))).rejects.toThrow();
    await expect(emit(rs.replace("saturating_sub(2)","wrapping_sub(2)"))).rejects.toThrow();
    await expect(emit(rs.replace("printer.show(x)","printer.unknown(x)"))).rejects.toThrow();
    await expect(emit(rs.replace("pub count: usize","pub count: String"))).rejects.toThrow("incorrect field");
    await expect(emit(rs,record.replace("pub fn show","fn show"))).rejects.toThrow();
    await expect(emit(rs,record.replace("show(&self","show(&mut self"))).rejects.toThrow();
    await expect(emit(rs,record.replace("-> String","-> bool"))).rejects.toThrow();
    await expect(emit(rs,record.replace("= Element<'a, 'b>;","= Option<Element<'a, 'b>>;"))).rejects.toThrow();
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60_000);

test("upstream diagnostic constructors preserve witness order and keep one callable target",()=>{
  const rs=read("compiler/"+diagnostics+".rs"),ts=read("output/"+diagnostics+".ts");
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
  expect(ts).toContain("static new<$p, $tcx extends $p>");
  expect(ts).toContain("witnesses.get(0).unwrap()");
  expect(ts.match(/map\(\$print_witness_pat\)/g)).toHaveLength(2);
  const input=read("output/"+dir+"/rustc.RustcPatCtxt.input.d.ts");
  expect(input).toContain("RustcPatCtxt<$p, $tcx extends $p>");
  expect(input).toContain("print_witness_pat(pat:");
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-vec-probe-"));
  try{
    const direct=buildProbe(tmp,"output/"+diagnostics+".ts");
    expect(direct.causes,direct.log).toBe(0);
    const entry="tests/vector-records-aot.ts",joint=buildProbe(tmp,entry);
    expect(joint.causes,joint.log).toBe(0);
    for(const args of [[process.execPath,entry],[joint.probe]]){
      const run=Bun.spawnSync(args,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      const [one,two,four,empty]=run.stdout.toString().trim().split("\n");
      expect(JSON.parse(one)).toEqual({span:{},count:1,witness_1:"🌿",witness_2:"",witness_3:"",remainder:0});
      expect(JSON.parse(two)).toEqual({span:{},count:2,witness_1:"🌿",witness_2:"漢字",witness_3:"",remainder:0});
      expect(JSON.parse(four)).toEqual({span:{},count:4,witness_1:"🌿",witness_2:"漢字",witness_3:"é",remainder:1});
      expect(empty).toBe("none 6");
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60_000);

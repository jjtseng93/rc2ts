import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,relative} from "node:path";
import {inputModule} from "../src/input-module";
import {moduleIndex} from "../src/modules";
import {sharedVectorView} from "../src/collection-types";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler");
const file=join(root,"rustc_codegen_ssa/src/mir/coverageinfo.rs");
const read=(p:string)=>readFileSync(p,"utf8");

function compare(dir:string,entry:string,expected:string,config?:string){
  const {probe,causes,log}=buildProbe(dir,entry,config);
  expect(causes,log).toBe(0);
  for(const cmd of [[process.execPath,entry],[probe]]){
    const result=Bun.spawnSync(cmd);
    expect(result.exitCode,result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toBe(expected);
  }
}

test("the borrowed coverage site follows its supertrait, shared vector view and derived bound",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-coverage-"));
  try{
    const out=join(dir,"out"),syn=join(dir,"syn.rs");
    // Supply the proc-macro registration locally. The handler being
    // inspected is the original Rust implementation in the compiler tree.
    await Bun.write(syn,`#[macro_export]
macro_rules! decl_derive {
  ([$name:ident $($attr:tt)*] => $handler:path) => {
    #[proc_macro_derive($name $($attr)*)]
    pub fn $name(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream($handler(input))
    }
  };
}`);
    const index=moduleIndex(root,out,undefined,new Map([["synstructure",{file:syn}]]));
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const ctx=resolver.recordIndex!(),scope=ctx.scope;
    const run=(rs:string)=>inputModule(rustTokens(rs,true),()=>ctx);
    const source=read(file),ts=translate(source,target,resolver);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain('import { FunctionCx, BuilderMethods } from "./@coverageinfo";');
    expect(ts).toContain("scope.inlined_instance(self.mir.source_scopes)");
    expect(ts).toContain("bx.add_coverage(instance, kind);");
    expect(ts.indexOf("// Determine")).toBeGreaterThan(ts.indexOf("codegen_coverage("));
    expect(ts.indexOf("// Handle")).toBeGreaterThan(ts.indexOf("self.monomorphize(inlined)"));
    expect(ts.indexOf("// Handle")).toBeLessThan(ts.indexOf("bx.add_coverage("));
    expect(read(join(import.meta.dir,"../output",relative(out,target)))).toEndWith(ts);
    await index.writePaths(new Map([[file,ts]]));
    const view=read(join(out,"rustc_middle/src/mir/mod.SourceScope.input.d.ts"));
    expect(view).toContain("inlined_instance<$tcx>");
    expect(view).toContain("IndexSlice<SourceScope,");
    expect(view).toContain(" | null;");
    const builder=read(join(out,"rustc_codegen_ssa/src/traits/builder.BuilderMethods.input.d.ts"));
    expect(builder).toContain("interface BuilderMethods<$a, $tcx>");
    expect(builder).toContain("add_coverage(instance: ");
    expect(run(source.replaceAll("codegen_coverage","observe").replaceAll("inlined)","incoming)")
      .replace("bx: &mut","builder: &mut").replace("bx.add","builder.add")))
      .toContain("return self.monomorphize(incoming);");
    // The parent module already imports the trait. Its children can
    // still see that private name when they use the parent as a glob.
    expect(run(source.replace("use crate::traits::*;","use crate::mir::*;"))).toBe(ts);
    for(const [from,to] of [
      ["use crate::traits::*;","use crate::missing::*;"],["use super::FunctionCx","use crate::traits::FunctionCx"],
      ["BuilderMethods<'a, 'tcx>","BuilderMethods<'tcx, 'a>"],["kind: &CoverageKind","kind: CoverageKind"],
      ["bx: &mut","bx: &"],["scope: SourceScope","scope: CoverageKind"],
      ["Some(inlined)","Ok(inlined)"],["if let","if"],["if let Some","if let None"],
      ["self.mir.source_scopes","self.mir.unavailable"],["&self.mir.source_scopes","self.mir.source_scopes"],
      ["self.monomorphize(inlined)","self.monomorphize(kind)"],["self.instance","kind"],
      ["self.monomorphize(inlined)","self.monomorphize(never_bound)"],
      ["bx.add_coverage(instance, kind);","bx.add_coverage(kind, instance);"],
      ["bx.add_coverage(","bx.unsupported("],["bx.add_coverage(instance, kind);","bx.add_coverage(inlined, kind);"]
    ]){
      expect(source).toContain(from);
      expect(run(source.replace(from,to)),to).toBeUndefined();
    }
    const cx=scope.find(["FunctionCx"])!.owner;
    const instance=cx.find(["Instance"])!.owner;
    const bounds=instance.derivedBounds;
    instance.derivedBounds=name=>bounds(name).map(row=>row.map(x=>x==="TyCtxt"?"Instance":x));
    expect(run(source)).toBeUndefined();
    instance.derivedBounds=bounds;
    const mir=scope.find(["SourceScope"])!.owner;
    const vector=mir.find(["IndexVec"])!,slice=mir.find(["IndexSlice"])!;
    expect(sharedVectorView(vector,slice)).toBeTrue();
    expect(sharedVectorView(vector,vector)).toBeFalse();
    const op=vector.owner.source().implementations.find(d=>d.row.includes("deref")&&d.row.includes("as_slice"))!;
    const at=op.row.indexOf("as_slice");
    op.row[at]="other_view";
    expect(sharedVectorView(vector,slice)).toBeFalse();
    expect(run(source)).toBeUndefined();
    op.row[at]="as_slice";
    expect(run(source)).toBe(ts);
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("an inherited method receives precisely one of the two possible instances",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-branch-"));
  try{
    compare(dir,join(import.meta.dir,"records-coverage-aot.ts"),"true false true false\nfalse true false true\n來源 🦀 1 2 1\n");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
test("a glob and a parent trait preserve zero and false in two independent optional expressions",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-values-"));
  try{
    const src=join(dir,"compiler"),out=join(dir,"out"),pkg=join(src,"events"),base=join(pkg,"src");
    const file=join(base,"report.rs");
    await Bun.write(join(pkg,"Cargo.toml"),'[package]\nname="events"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(base,"lib.rs"),"pub mod report; pub mod input; pub mod handlers;");
    await Bun.write(join(base,"handlers.rs"),`
pub trait SendEvent<'cx> { fn write(&mut self, flag: bool, count: u32); }
pub trait Intermediate<'s>: SendEvent<'s> {}
pub trait Sink<'left, 'right>: Intermediate<'right> {}
`);
    await Bun.write(join(base,"input.rs"),`
pub struct Probe { pub ok: bool, pub fallback: u32 }
impl Probe {
    pub fn status(&self) -> Option<bool> { Some(self.ok) }
    pub fn count(&self) -> Option<u32> { Some(self.fallback) }
}
`);
    const rs=`use crate::input::Probe;
use crate::handlers::*;
pub fn report<'a, 'b, B: Sink<'a, 'b>>(source:&Probe, out:&mut B) {
    // 保留標記 💡
    let flag = if let Some(value) = source.status() { value } else { source.ok };
    let n = if let Some(value) = source.count() { value } else { source.fallback };
    out.write(flag,n);
}`;
    await Bun.write(file,rs);
    const index=moduleIndex(src,out),entry=index.target(file),r=index.resolver(file,entry,()=>undefined,true);
    const result=translate(rs,entry,r);
    expect(result).toContain('import { Probe, Sink } from "./@report";');
    expect(result.match(/value !== null/g)).toHaveLength(2);
    expect(result.indexOf("// 保留標記 💡")).toBeGreaterThan(result.indexOf("function report"));
    const run=(s:string)=>inputModule(rustTokens(s,true),r.recordIndex!);
    for(const [from,to] of [["source.status()","source.count()"],["source.ok","source.fallback"],
        ["{ value }","{ wrong }"],["n);","value);"],["&mut B","&B"],["source.count()","source.count(n)"]])
      expect(run(rs.replace(from,to)),to).toBeUndefined();
    await index.writePaths(new Map([[file,result]]));
    await Bun.write(entry,result);
    const testFile=join(out,"probe.ts");
    await Bun.write(testFile,`
import {report} from "./events/src/report";
let missing=false,reads=0,queries=0;
const source={get ok(){reads++;return true;},get fallback(){reads++;return 42;},
  status(){queries++;return missing?null:false;},count(){queries++;return missing?null:0;}};
const sink={write(flag:boolean,n:number){console.log(flag,n);}};
report(source,sink);
missing=true;
report(source,sink);
console.log(queries,reads);
`);
    compare(dir,testFile,"false 0\ntrue 42\n4 2\n",join(out,"tsconfig.json"));
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

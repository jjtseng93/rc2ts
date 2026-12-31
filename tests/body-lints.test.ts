import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyLints} from "../src/body-lints";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {fileSimilarity} from "../src/similarity-review";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const rel="rustc_lint/src/flow.rs";
const source=String.raw`use rustc_lint_defs::{declare_lint, declare_lint_pass, impl_lint_pass};
use crate::{LateContext, LateLintPass, EarlyContext, EarlyLintPass};
use rustc_ast::Crate;

declare_lint! {
    pub MISSING_MODULE_DOCS,
    Warn,
    "a public module has no visible documentation",
}

declare_lint_pass!(CheckModuleDocs => [MISSING_MODULE_DOCS]);

impl<'tcx> LateLintPass<'tcx> for CheckModuleDocs {
    fn check_crate(&mut self, cx: &LateContext<'_>) {
        if cx.visible && !cx.has_overview {
            cx.notify(MISSING_MODULE_DOCS, "the crate needs an overview");
        }
        if cx.only_module && cx.visible && !cx.documented {
            cx.notify(MISSING_MODULE_DOCS, "add documentation to the public module");
        }
    }
    fn check_crate_post(&mut self, cx: &LateContext<'tcx>) {
        if cx.visible && cx.reexports && !cx.public_items_documented {
            cx.notify(MISSING_MODULE_DOCS, "document reexported items in this module");
        }
    }
}

declare_lint! {
    pub EMPTY_MODULE,
    Warn,
    "an empty module is only useful as a placeholder",
}

pub struct CountEmpty { pub count: u32 }
impl_lint_pass!(CountEmpty => [EMPTY_MODULE]);

impl EarlyLintPass for CountEmpty {
    fn check_crate(&mut self, cx: &EarlyContext<'_>, krate: &Crate) {
        if krate.is_empty && !cx.placeholder {
            self.count += 1;
            cx.notify(EMPTY_MODULE, "remove this empty module");
        }
    }
}
`;
const contexts=String.raw`use rustc_lint_defs::Lint;
pub struct LateContext<'tcx> {
    pub visible: bool, pub has_overview: bool, pub only_module: bool, pub documented: bool,
    pub reexports: bool, pub public_items_documented: bool, pub name: &'tcx str,
    pub sink: fn(&'static Lint, &str),
}
impl<'tcx> LateContext<'tcx> {
    pub fn notify(&self, lint: &'static Lint, text: &str) { (self.sink)(lint, text); }
}
pub struct EarlyContext<'tcx> {
    pub placeholder: bool, pub name: &'tcx str, pub sink: fn(&'static Lint, &str),
}
impl<'tcx> EarlyContext<'tcx> {
    pub fn notify(&self, lint: &'static Lint, text: &str) { (self.sink)(lint, text); }
}
`;
const caller=String.raw`import {CheckModuleDocs,CountEmpty,MISSING_MODULE_DOCS,EMPTY_MODULE} from "./rustc_lint/src/flow";
import type {LateContext,EarlyContext,LateLintPass,EarlyLintPass} from "./rustc_lint/src/@flow";
const late=new CheckModuleDocs(),early=new CountEmpty({count:0});
const before=late.get_lints();
console.log(late.name(),early.name(),before!==late.get_lints(),before[0]===late.clone().get_lints()[0],
            CheckModuleDocs.lint_vec()[0]===MISSING_MODULE_DOCS,CountEmpty.lint_vec()[0]===EMPTY_MODULE);
function visit(p:LateLintPass<string>,q:EarlyLintPass){
    const cx:LateContext<string>={
        visible:false,only_module:true,has_overview:false,documented:false,
        reexports:true,public_items_documented:false,
        notify(lint,text){console.log(lint===MISSING_MODULE_DOCS,text);}
    };
    const ex:EarlyContext<string>={
        placeholder:true,notify(lint,text){console.log(lint===EMPTY_MODULE,text);}
    };
    p.check_crate(cx);
    q.check_crate(ex,{is_empty:true});
    ex.placeholder=false;
    q.check_crate(ex,{is_empty:true});
    cx.visible=true;
    p.check_crate(cx);
    p.check_crate_post(cx);
}
visit(late,early);
console.log(early.count,early.get_lints()[0]===EMPTY_MODULE);
`;

async function setup(root:string){
  const compiler=join(import.meta.dir,"..","compiler");
  // Keep the actual declaration macros, callback tables, and field types.
  for(const key of [
    "rustc_ast/Cargo.toml","rustc_ast/src/attr/version.rs","rustc_span/Cargo.toml",
    "rustc_span/src/symbol.rs","rustc_span/src/edition.rs","rustc_lint_defs/src/lib.rs",
    "rustc_lint_defs/src/lint_name.rs","rustc_lint_defs/src/builtin.rs","rustc_lint_defs/Cargo.toml",
    "rustc_lint/src/passes.rs","rustc_lint/Cargo.toml"
  ])await Bun.write(join(root,key),Bun.file(join(compiler,key)));
  await Bun.write(join(root,"rustc_span/src/lib.rs"),"pub mod edition; pub mod symbol; pub use symbol::Symbol;");
  await Bun.write(join(root,"rustc_ast/src/lib.rs"),"pub mod attr; pub struct Crate { pub is_empty: bool }");
  await Bun.write(join(root,"rustc_ast/src/attr/mod.rs"),"pub mod version;");
  await Bun.write(join(root,"rustc_lint/src/lib.rs"),"mod context; mod passes; mod flow; "+
    "pub use passes::{LateLintPass, EarlyLintPass}; pub use context::{LateContext, EarlyContext};");
  await Bun.write(join(root,"rustc_lint/src/context.rs"),contexts);
  await Bun.write(join(root,rel),source);
}

test("declarative lint macros keep static identity and dispatch stateful early and late visitors",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-lints-")),root=join(dir,"compiler");
  try{
    await setup(root);
    const file=join(root,rel);
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=moduleIndex(root,out,hostCfg(arch,"linux"));
      const target=index.target(file),resolve=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolve);
      expect(fileSimilarity(rel,source,ts).rawScore).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("class CountEmpty implements EarlyLintPass");
      expect(ts).toContain("this: CheckModuleDocs & LateLintPass<$tcx>");
      expect(ts.indexOf("class CheckModuleDocs")).toBeLessThan(ts.indexOf("const EMPTY_MODULE"));
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await Bun.file(join(out,"rustc_lint/src/@flow.d.ts")).text();
      expect(api).toContain("check_crate<$in0>(cx: EarlyContext<$in0>, arg1: Crate): void;");
      expect(api).toContain("check_crate_post(cx: LateContext<$tcx>): void;");
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const audit=auditProbe(dir,target,cfg);
      expect(audit.causes,audit.log).toBe(0);
      const build=buildProbe(dir,entry,cfg);
      expect(build.causes,build.log).toBe(0);
      for(const cmd of [[process.execPath,entry],[build.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trimEnd().split("\n")).toEqual([
          "CheckModuleDocs CountEmpty true true true true",
          "true remove this empty module","true the crate needs an overview",
          "true add documentation to the public module","true document reexported items in this module","1 true"
        ]);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
test("macro bodies and callback contracts must agree with their indexed source",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-lint-contract-")),root=join(dir,"compiler");
  try{
    await setup(root);
    const file=join(root,rel);
    const read=async(rs:string)=>{
      await Bun.write(file,rs);
      const index=moduleIndex(root,join(dir,"out"),hostCfg("arm64","linux"));
      const resolver=index.resolver(file,index.target(file),()=>undefined,true);
      return ()=>bodyLints(rustTokens(rs),resolver.recordIndex!(),resolver.compatPath??"@rc2ts/compat",resolver);
    };
    for(const [a,b] of [
      ["check_crate_post(","check_unknown("],["check_crate_post(","check_crate("],
      ["cx: &LateContext<'tcx>","cx: &EarlyContext<'tcx>"],
      ["fn check_crate(&mut self","fn check_crate(&self"],
      ["krate: &Crate","krate: &mut Crate"],["cx: &EarlyContext<'_>, krate: &Crate","cx: &EarlyContext<'_>"],
      ["CountEmpty => [EMPTY_MODULE]","CountEmpty => [UNKNOWN]"],
      ["cx.visible","cx.unknown"],["cx.notify(EMPTY_MODULE","cx.notify(true"],
      ["pub count: u32","pub count: u32, pub name: bool"],
    ]){
      expect(source).toContain(a);
      expect(await read(source.replace(a,b)),b).toThrow(SyntaxError);
    }
    const key="declare_lint_pass!(CheckModuleDocs => [MISSING_MODULE_DOCS]);";
    const before=source.replace(key,"").replace("declare_lint! {",key+"\ndeclare_lint! {");
    const forward=(await read(before))();
    expect(forward.indexOf("const MISSING_MODULE_DOCS")).toBeLessThan(forward.indexOf("class CheckModuleDocs"));
    const passes=join(root,"rustc_lint/src/passes.rs"),raw=await Bun.file(passes).text();
    const changed=raw.replace(") {})*",') { panic!("nonempty default"); })*');
    expect(changed).not.toBe(raw);
    await Bun.write(passes,changed);
    expect(await read(source)).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

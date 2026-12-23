import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {staticRecords} from "../src/host-statics";
import {moduleIndex} from "../src/modules";
import {groupEnd,hostCfg,rustTokens} from "../src/rust";
import {similarity,checkSimilarity,SimilarityError} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler");
const base="rustc_lint_defs/src/builtin",file=join(root,base+".rs"),source=readFileSync(file,"utf8");

test("expanded statics preserve all lint records and the ordered hardwired subset",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-statics-")),out=join(dir,"out"),cfg=join(out,"tsconfig.json");
  try{
    const items=rustTokens(source),open=items.indexOf("vec")+2;
    const names=items.filter((_,i)=>items[i-1]==="pub"&&items[i+1]===",");
    const list=items.slice(open+1,groupEnd(items,open)-1).filter(t=>t!==",");
    expect(names.length).toBe(153);
    expect(list.length).toBe(149);
    const projection=join(out,"rustc_lint_defs/src/lib.Lint.statics.ts");
    let prev:string|undefined,provider:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file);
      const ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("/// The \`forbidden_lint_groups\` lint");
      expect(ts).toContain('new Lint("ARITHMETIC_OVERFLOW", Level.Deny');
      if(prev)expect(ts).toBe(prev);
      prev=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const projected=readFileSync(projection,"utf8");
      expect(projected).toContain("readonly eval_always: bool = false");
      if(provider)expect(projected).toBe(provider);
      provider=projected;
      for(const path of [target,projection]){
        const {causes,log}=auditProbe(dir,path,cfg);
        expect(causes,log).toBe(0);
      }
    }

    const caller=join(out,"caller.ts");
    await Bun.write(caller,`
import {hardwired,${names.join(", ")}} from "./${base}";
const one=hardwired.lint_vec(),two=hardwired.lint_vec();
if(one===two||one[0]!==two[0]||Object.isFrozen(one))throw Error("expected fresh vectors of shared statics");
const last=one.pop();
if(!last||two.length!==one.length+1)throw Error("expected independently mutable vectors");
one.push(last);
for(const item of one){
  if(!Object.isFrozen(item))throw Error("mutable static");
  if(item.edition_lint_opts&&!Object.isFrozen(item.edition_lint_opts))throw Error("mutable edition tuple");
  if(item.future_incompatible&&(!Object.isFrozen(item.future_incompatible)||
     !Object.isFrozen(item.future_incompatible.reason)))throw Error("mutable nested record");
}
const info=COHERENCE_LEAK_CHECK.future_incompatible;
if(!info)throw Error("missing release metadata");
for(const value of Object.values(info.reason)){
  if(!Object.isFrozen(value))throw Error("mutable variant payload");
  for(const nested of Object.values(value))if(!Object.isFrozen(nested))throw Error("mutable tuple record");
}
console.log(JSON.stringify([${names.join(", ")}]));
console.log(JSON.stringify(one));
`);
    const {probe,causes,log}=buildProbe(dir,caller,cfg);
    expect(causes,log).toBe(0);
    let prevOutput:string|undefined;
    for(const cmd of [[process.execPath,caller],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir,env:{PATH:dir,HOME:dir,TMPDIR:dir}});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      const output=run.stdout.toString();
      if(prevOutput)expect(output).toBe(prevOutput);
      prevOutput=output;
      const [all,selected]=output.trimEnd().split("\n").map(line=>JSON.parse(line));
      expect(all.map((r:{name:string})=>r.name)).toEqual(names);
      expect(selected.map((r:{name:string})=>r.name)).toEqual(list);
      const get=(name:string)=>all[names.indexOf(name)];
      expect(get("FORBIDDEN_LINT_GROUPS")).toMatchObject({
        default_level:2,desc:"applying forbid to lint-groups",ignore_deny_warnings:true,eval_always:false,
        future_incompatible:{reason:{FutureReleaseError:{issue_number:81670,report_in_deps:1}},explain_reason:true}
      });
      expect(get("ARITHMETIC_OVERFLOW")).toMatchObject({eval_always:true,default_level:4,feature_gate:null});
      expect(get("MUST_NOT_SUSPEND").feature_gate).toBe("must_not_suspend");
      expect(get("UNSAFE_OP_IN_UNSAFE_FN")).toMatchObject({
        default_level:0,edition_lint_opts:[3,2],
        future_incompatible:{reason:{EditionError:{edition:3,page_slug:"unsafe-op-in-unsafe-fn"}},explain_reason:false}
      });
      expect(get("COHERENCE_LEAK_CHECK").future_incompatible.reason.Custom)
        .toEqual(["the behavior may change in a future release",{issue_number:56105,report_in_deps:0}]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("static macro aliases resolve before the raw similarity gate, invalid inputs fail closed",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-user-static-")),root=join(dir,"compiler"),out=join(dir,"out");
  const lib=join(root,"sample/src/lib.rs"),file=join(root,"sample/src/table.rs");
  const provider=`pub mod table;
pub enum Severity { Quiet, Warning, Error }
pub use Severity::*;
pub struct Rule {
    pub key: &'static str,
    pub severity: Severity,
    pub text: &'static str,
    pub active_by_default: bool = true,
    pub scheduled_for_removal: Option<PlannedChange> = None,
    pub report_only_in_local_code: bool = false,
}
pub struct PlannedChange {
    pub cause: RemovalReason,
    pub print_help: bool,
}
pub struct ReleaseNote {
    pub ticket: usize,
    pub reporting: Reporting,
}
pub enum Reporting { Local, Everywhere }
pub enum RemovalReason {
    UnsupportedSyntax(ReleaseNote),
    SupersededSyntax(ReleaseNote),
}
pub const fn deprecate(ticket: usize, reporting: Reporting) -> PlannedChange {
    PlannedChange::schedule(RemovalReason::UnsupportedSyntax(ReleaseNote { ticket, reporting }))
}
pub const fn supersede(ticket: usize, reporting: Reporting) -> PlannedChange {
    PlannedChange::schedule(RemovalReason::SupersededSyntax(ReleaseNote { ticket, reporting }))
}
impl PlannedChange {
    const fn schedule(cause: RemovalReason) -> Self {
        PlannedChange { cause, print_help: true }
    }
    pub const fn without_help(self) -> Self {
        Self { print_help: false, ..self }
    }
}
pub type Rules = Vec<&'static Rule>;
#[macro_export]
macro_rules! rule {
    ($vis:vis $id:ident, $severity:ident, $message:expr,
       $(@update = $update:expr,)? $($toggle:ident,)*) => (
        $vis static $id: &$crate::Rule = {
            use $crate::{deprecate, supersede};
            &$crate::Rule {
                key: stringify!($id),
                severity: $crate::$severity,
                text: $message,
                $(scheduled_for_removal: Some($update),)?
                $($toggle: true,)*
                ..
            }
        };
    );
}`;
  const input=`use crate::{rule as configure, Reporting as Policy};
pub mod registry {
    use super::*;
    pub fn rules()->crate::Rules { vec![MISSING_DOCS,MISSING_TESTS,UNSUPPORTED_PLATFORMS] }
}
configure! {
    pub MISSING_DOCS, Warning,
    "公開函式缺少說明 🦀",
    @update = deprecate(1024,Policy::Local).without_help(),
    report_only_in_local_code,
}
configure! {
    pub MISSING_TESTS, Quiet,
    "new features must provide a regression test",
    @update = supersede(712,Policy::Everywhere),
}
configure! {
    pub UNSUPPORTED_PLATFORMS, Error,
    "the selected platform is unsupported in this release",
    report_only_in_local_code,
}
`;
  try{
    await Bun.write(join(root,"sample/Cargo.toml"),'[package]\nname="sample"\nversion="0.1.0"\nedition="2024"\n');
    async function candidate(libSource=provider,src=input){
      await Bun.write(lib,libSource);
      await Bun.write(file,src);
      const index=moduleIndex(root,out,hostCfg()),target=index.target(file);
      const resolver=index.resolver(file,target,()=>undefined,true);
      return {ts:staticRecords(rustTokens(src,"docs"),resolver.recordIndex!,"@rc2ts/compat"),index,target};
    }
    const {ts,target}=await candidate();
    expect(ts).toContain("Reporting as Policy");
    expect(ts).toContain("deprecate(1024, Policy.Local)");
    expect(ts).toContain("公開函式缺少說明 🦀");
    // The imports and namespace dominate this three-entry input. Confirm
    // the small caller cannot borrow its provider's passing score.
    expect(()=>checkSimilarity("sample",input,ts!)).toThrow(SimilarityError);
    expect(await Bun.file(target).exists()).toBe(false);
    for(const broken of [
      input.replace("Policy::Local","Policy::Unknown"),
      input.replace("MISSING_DOCS,MISSING_TESTS","MISSING_DOCS,UNKNOWN"),
      input.replace("supersede(712","deprecate(true"),
      input.replace("without_help()","missing()"),
      input.replace("report_only_in_local_code,","report_only_in_local_code,report_only_in_local_code,"),
      input.replace("pub MISSING_DOCS","pub MISSING_TESTS"),
      input.replace("Reporting as Policy","Severity as Policy"),
      input+"\nfn extra() {unimplemented!();}",
    ])expect((await candidate(provider,broken)).ts).toBeUndefined();
    for(const broken of [
      provider.replace("Severity,","Reporting,"),
      provider.replace("pub const fn without_help","const fn without_help"),
      provider.replace("print_help: true","print_help: ticket"),
      provider.replace("print_help: false","print_help: unknown()"),
      provider.replace(" = true,"," = 5,"),
      provider.replace("key: stringify!($id),",""),
      provider.replace("Severity::*","Reporting::*"),
      provider.replace("deprecate, supersede","deprecate, missing"),
    ])expect((await candidate(broken)).ts).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

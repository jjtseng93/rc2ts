import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {groupEnd,hostCfg,rustTokens} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {expandImports,importRules} from "../src/macro-imports";
import {fileSimilarity} from "../src/similarity-review";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"..","compiler"),rel="rustc_lint/src/passes.rs",path=join(root,rel);
const rs=await Bun.file(path).text(),tokens=rustTokens(rs);
function expand(name:string,args:string[]){
  const open=tokens.findIndex((x,i)=>x===name&&tokens[i-2]==="macro_rules")+1;
  const rules=importRules(tokens.slice(open+1,groupEnd(tokens,open)-1),true);
  const out=expandImports(rules,args,"compiler");
  if(!out)throw SyntaxError(name);
  return out;
}
function expected(){
  const outputs:string[][]=[],names:string[][]=[];
  for(const phase of ["late","early"]){
    const call=expand(phase+"_lint_methods",rustTokens("accept,[]"));
    const start=call.indexOf("[",6),methods=call.slice(start,groupEnd(call,start));
    names.push(methods.filter((_,i)=>methods[i-1]==="fn"));
    outputs.push(
      expand("declare_combined_"+phase+"_lint_pass",[...rustTokens("[pub X,[A:one(),B:two(),]],"),...methods]),
      expand("expand_combined_"+phase+"_lint_pass_methods",[...rustTokens("[First,Second],"),...methods]),
      expand("expand_combined_"+phase+"_lint_pass_method",rustTokens("[First,Second], this, check_expr, (context,x)")),
    );
  }
  return {outputs,names};
}

// Exercise the two methods referenced by each consumer: one override,
// one inherited default. The compile-time assignments also check that the
// two contexts and the method argument types are not interchangeable.
const caller=`
import {LateLintPass, EarlyLintPass, type EarlyLintPassObject, type LateLintPassObject,
    late_lint_methods, early_lint_methods,
    declare_combined_early_lint_pass, declare_combined_late_lint_pass,
    expand_combined_late_lint_pass_method, expand_combined_late_lint_pass_methods,
    expand_combined_early_lint_pass_method, expand_combined_early_lint_pass_methods} from "./rustc_lint/src/passes";

const list = <T>(_:unknown, rows:T) => rows;
const late = late_lint_methods(list, []), early = early_lint_methods(list, []);

console.log(JSON.stringify([
    declare_combined_late_lint_pass("pub", "X", [["A","one()"],["B","two()"]], late, "compiler"),
    expand_combined_late_lint_pass_methods("[First, Second]", late, "compiler"),
    expand_combined_late_lint_pass_method(["First", "Second"], "this", "check_expr", "(context, x)"),
    declare_combined_early_lint_pass("pub", "X", [["A","one()"],["B","two()"]], early, "compiler"),
    expand_combined_early_lint_pass_methods("[First, Second]", early, "compiler"),
    expand_combined_early_lint_pass_method(["First", "Second"], "this", "check_expr", "(context, x)"),
]));
const out: string[] = [];
type Early = EarlyLintPassObject;
type Late = LateLintPassObject<number>;
const arg = <T>() => ({} as T);
const cx = arg<Parameters<Late["check_crate"]>[0]>();
const [ec, node] = [arg<Parameters<Early["check_crate"]>[0]>(), arg<Parameters<Early["check_crate"]>[1]>()] as const;
const first: Pick<Late, "name"|"get_lints"|"check_crate"|"check_crate_post"> = {
    check_crate_post: LateLintPass.check_crate_post,
    name(){ return "late"; },
    get_lints(){ return []; },
    check_crate(context){ if (context===cx) out.push('late'); },
};
const second: Pick<Early, "name"|"get_lints"|"check_crate"|"check_crate_post"> = {
    check_crate_post: EarlyLintPass.check_crate_post,
    name(){ return "early"; },
    get_lints(){ return []; },
    check_crate(context, item){ if (context===ec && item===node) out.push('early'); },
};
first.check_crate(cx);
second.check_crate(ec, node);
first.check_crate_post(cx);
second.check_crate_post(ec, node);
console.log(JSON.stringify([out, Object.keys(LateLintPass), Object.keys(EarlyLintPass)]));
`;

test("lint method callbacks preserve every signature and dispatch through typed pass objects",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-pass-callbacks-"));
  try{
    const {outputs,names}=expected();
    expect(names.every(list=>list.length>25)).toBeTrue();
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(root,out,hostCfg(arch,"linux"),new Map());
      const target=idx.target(path);
      const emit=(text:string)=>translate(text,target,idx.resolver(path,target,()=>undefined,true));
      const ts=emit(rs);
      expect(fileSimilarity(rel,rs,ts).rawScore).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('import type { LintPass } from "rustc_lint_defs"');
      expect(ts).toContain("import type { EarlyContext, LateContext }");
      expect(ts).toContain("check_body: fn(");
      expect(ts).toContain("return $macro($args, $late);");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[path,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const module=auditProbe(dir,target,config);
      expect(module.causes,module.log).toBe(0);
      const build=buildProbe(dir,entry,config);
      expect(build.causes,build.log).toBe(0);
      for(const cmd of [[process.execPath,entry],[build.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        const [a,b]=run.stdout.toString().trimEnd().split("\n");
        expect((JSON.parse(a) as string[]).map(x=>rustTokens(x))).toEqual(outputs);
        expect(JSON.parse(b)).toEqual([["late","early"],...names]);
      }
      if(arch==="arm64"){
        const invalid=join(out,"wrong.ts");
        await Bun.write(invalid,caller+"\nfirst.check_crate(ec);\nsecond.check_crate(ec,cx);\n");
        expect(()=>auditProbe(dir,invalid,config)).toThrow(/TS2345/);
        for(const bad of [
          rs.replace("rustc_hir::Body","rustc_hir::Missing"),
          rs.replace("rustc_hir::Body<'tcx>","rustc_hir::Body"),
          rs.replace("rustc_hir::Body<'tcx>","rustc_hir::Body<'other>"),
          rs.replace("use rustc_lint_defs::LintPass;","use crate::context::LintPass;"),
          rs.replace("use crate::context::{EarlyContext, LateContext};","use crate::context::LateContext;"),
          rs.replace("fn check_crate_post();","fn check_crate();"),
          rs.replace("fn check_crate();","fn __proto__();"),
          rs.replace("fn check_crate();","fn check_crate(x: bool, x: bool);"),
          rs.replace("fn check_crate();","fn check_crate() -> bool;"),
          rs.replace("pub trait LateLintPass","pub trait Other"),
          rs.replace("fn $name(&mut self","fn $other(&mut self"),
          rs.replace("$(_: $arg),*) {}","$(_: $arg),*) { panic!() }"),
          rs.replace("late_lint_methods!(declare_late_lint_pass, []);","late_lint_methods!(declare_early_lint_pass, []);"),
          rs.replace("$(fn $name:ident","$(fn $name:expr"),
          rs.replace("$pass.$name $params","$pass.$name $missing"),
          rs.replace("$($param: $arg),*","$($param: $arg),+"),
          rs.replace("Box<dyn EarlyLintPass>","Box<dyn LateLintPass>"),
          "#[cfg(any())]\n"+rs,
          rs+"\nfn unrelated(){}",
        ]){
          expect(bad).not.toBe(rs);
          expect(()=>emit(bad)).toThrow();
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

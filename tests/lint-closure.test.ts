import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync,cpSync} from "node:fs";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {rustTokens,hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {lintPass} from "../src/lint-pass";
import {buildProbe,auditProbe} from "./native-audit";

const caller=String.raw`
import {AsyncClosureUsage,CLOSURE_RETURNING_ASYNC_BLOCK} from "./rustc_lint/src/async_closures";
import * as h from "rustc_hir/hir/@Closure";
import type {LateContext} from "./rustc_lint/src/async_closures.imports";
class S{constructor(readonly n:number){} shrink_to_lo(){return insert;}}
const outer=new S(0),async_span=new S(1),insert=new S(2),deletion=new S(3);
const input:h.Expr={hir_id:5,kind:{tag:h.ExprTag.Closure,block:null,closure:{body:9,kind:{tag:h.ClosureTag.Closure,inner:null},fn_decl_span:outer}}};
const pass=new AsyncClosureUsage();
console.log(pass.name(),pass.get_lints()[0]===CLOSURE_RETURNING_ASYNC_BLOCK,AsyncClosureUsage.lint_vec()[0]===CLOSURE_RETURNING_ASYNC_BLOCK);
for(let i=0;i<6;i++){
 const inner:h.Expr={hir_id:6,kind:{tag:h.ExprTag.Closure,block:null,closure:{
   body:7,fn_decl_span:async_span,
   kind:{tag:h.ClosureTag.Coroutine,inner:{tag:h.CoroutineTag.Desugared,
     flavor:i===1?h.CoroutineDesugaring.Gen:h.CoroutineDesugaring.Async,source:i===2?h.CoroutineSource.Closure:h.CoroutineSource.Block}}}}};
 const value:h.Expr={hir_id:4,kind:{tag:h.ExprTag.Block,closure:null,block:{expr:i===3?null:inner,stmts:i===4?[0]:[],label:i===5?0:null}}};
 const cx:LateContext={tcx:{
   hir_body(id){if(id!==9)throw Error("body");return {value};},
   sess:{source_map(){return {span_extend_while_whitespace(at){if(at!==async_span)throw Error("wrong span");return deletion;}};}},
   emit_node_span_lint(lint,id,span,d){console.log(i,lint===CLOSURE_RETURNING_ASYNC_BLOCK,id,span===outer,d.async_decl_span===async_span,d.sugg.deletion_span===deletion,d.sugg.insertion_span===insert);}
 }};
 pass.check_expr(cx,input);
}
`;

test("closure bodies, nested HIR patterns and local Diagnostic records resolve under both target architectures",async()=>{
  const compiler=resolve(import.meta.dir,"../compiler"),dir=mkdtempSync(join(tmpdir(),"rc2ts-closure-"));
  const root=join(dir,"compiler"),out=join(dir,"out"),file=join(root,"rustc_lint/src/async_closures.rs");
  try{
    // Exercise real HIR declarations with explicit proc-macro metadata
    // in the test crate. No registry or Cargo is needed by this fixture.
    for(const id of ["rustc_lint","rustc_middle","rustc_ast","rustc_hir","rustc_span","rustc_lint_defs","rustc_session"])
      cpSync(join(compiler,id),join(root,id),{recursive:true});
    await Bun.write(join(root,"rustc_macros/Cargo.toml"),Bun.file(join(compiler,"rustc_macros/Cargo.toml")));
    await Bun.write(join(root,"rustc_macros/src/lib.rs"),[
      "#[proc_macro_derive(Diagnostic, attributes(diag,label,subdiagnostic))]",
      "pub fn diagnostic(input: TokenStream) -> TokenStream { input }",
      "#[proc_macro_derive(Subdiagnostic, attributes(multipart_suggestion,suggestion_part))]",
      "pub fn subdiagnostic(input: TokenStream) -> TokenStream { input }"
    ].join("\n"));
    const source=readFileSync(file,"utf8");
    let prev:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(prev)expect(ts).toBe(prev);
      prev=ts;
      expect(ts).toContain('suggestion_part(code="async ")');
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat",r);
      const renamed=render(source.replaceAll("AsyncClosureUsage","DifferentUsage").replace("CoroutineDesugaring::Async","CoroutineDesugaring::Gen")
        .replace("CoroutineSource::Block","CoroutineSource::Closure"));
      expect(renamed).toContain("class DifferentUsage");
      expect(renamed).toContain("hir.CoroutineDesugaring.Gen, hir.CoroutineSource.Closure");
      for(const [a,b] of [
        ["stmts: []","stmts: [first]"],["Some(tail)","Some(other)"],["CoroutineSource::Block","CoroutineSource::Missing"],
        [".span_extend_while_whitespace(",".other("],["shrink_to_lo()","unverified()"],["suggestion_part(code","unrecognized(code"]
      ])expect(render(source.replaceAll(a,b))).toBeUndefined();
    }
    const aliased=source.replaceAll("hir::","ir::").replace("as hir","as ir");
    await Bun.write(file,aliased);
    const other=moduleIndex(root,out,hostCfg("x64")),dest=other.target(file);
    expect(translate(aliased,dest,other.resolver(file,dest,()=>undefined,true))).toContain("ir.ExprKind.Closure(");
    const cfg=join(out,"tsconfig.json");
    for(const rel of ["rustc_lint/src/async_closures.ts","rustc_lint/src/async_closures.imports.ts","rustc_hir/src/hir.Closure.ts"]){
      const {causes,log}=auditProbe(dir,join(out,rel),cfg);
      expect(causes,log).toBe(0);
    }
    const entry=join(out,"caller.ts");
    await Bun.write(entry,caller);
    const {probe,causes,log}=buildProbe(dir,entry,cfg);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("AsyncClosureUsage true true\n0 true 5 true true true true\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

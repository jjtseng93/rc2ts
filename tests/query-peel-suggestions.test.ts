import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {ImplicitProvenanceCasts,IMPLICIT_PROVENANCE_CASTS} from "../output/rustc_lint/src/implicit_provenance_casts";
import {ExprPrecedence} from "../output/rustc_ast/src/util/parser.ExprPrecedence";
import type {LateContext,hir} from "../output/rustc_lint/src/@implicit_provenance_casts";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/implicit_provenance_casts",dep="rustc_lint/src/utils",tags="rustc_ast/src/util/parser.ExprPrecedence";

test("generic lint helpers link a translated static string query, exhaustive boolean arms and diagnostic fields",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-suggestions-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file);
    const source=readFileSync(file,"utf8"),q=readFileSync(join(out,dep+".ts"),"utf8");
    const run=(s:string,query=q)=>translate(s,dest,index.resolver(file,dest,
      path=>path===join(compiler,dep+".rs")?query:undefined,true));
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const rust=readFileSync(join(compiler,"rustc_ast/src/util/parser.rs"),"utf8").match(/pub enum ExprPrecedence \{[^}]+\}/)![0];
    expect(similarity(rust,readFileSync(join(out,tags+".ts"),"utf8"))).toBeGreaterThanOrEqual(.6);
    expect(run(source.replaceAll("lint_ptr2int","report_pointer"))).toContain("function report_pointer(");
    expect(run(source.replace('unwrap_or("core")','unwrap_or("🦀")'))).toContain('?? "🦀"');
    expect(()=>run(source,"")).toThrow();
    for(const [from,to] of [
      ["strict_provenance_lints,","unknown_lint_feature,"],["(true, true) =>","(true, false) =>"],
      ["NeedsParensCast { expr_span,","NeedsParensCast {"],["Other { cast_span }","Other { expr_span }"],
      ["cast_to_ty.is_usize()","cast_to_ty.is_unknown()"],["cx.precedence(cast_from_expr)","cx.precedence(cast_to_hir)"],
      ["ExprPrecedence::Unambiguous","ExprPrecedence::NoSuchVariant"],["expr.hir_id, expr.span","expr.span, expr.hir_id"],
      ["krate: &'static str","krate: &str"],["(needs_parens, needs_cast)","(needs_parens, cast_span)"],
    ]){
      expect(source).toContain(from);
      expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("suggestion payloads retain original span boundaries and lint identity",()=>{
  function span(lo:number,hi:number):hir.Ty["span"] & {lo:number;hi:number}{
    return {lo,hi,can_be_used_for_suggestions:()=>true,shrink_to_lo:()=>span(lo,lo),shrink_to_hi:()=>span(hi,hi),
      to(end){if("hi" in end&&typeof end.hi==="number")return span(lo,end.hi);throw Error("bad endpoint");}};
  }
  const base:hir.Expr={hir_id:1,kind:{Cast:null},span:span(2,7)};
  const expr:hir.Expr={hir_id:2,kind:{Cast:{expr:base,ty:{span:span(12,15)}}},span:span(2,15)};
  const cx:LateContext={precedence:()=>ExprPrecedence.Sum,
    typeck_results:()=>({expr_ty:e=>({is_usize:()=>false,is_integral:()=>e===expr,is_raw_ptr:()=>e===base})}),
    tcx:{hir_krate_attrs:()=>[],emit_node_span_lint(l,id,s,d){
      expect(l).toBe(IMPLICIT_PROVENANCE_CASTS);
      expect(id).toBe(2);expect(s).toBe(expr.span);
      expect(d).toMatchObject({krate:"std",sugg:{tag:"NeedsParensCast",expr_span:{lo:2,hi:2},cast_span:{lo:7,hi:15}}});
      count++;
    }}};
  const visitor=new ImplicitProvenanceCasts();
  let count=0;
  visitor.check_expr(cx,base);visitor.check_expr(cx,expr);
  expect(count).toBe(1);
});

test("native AOT and JIT cover both cast directions and lazy spans",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-suggestions-"));
  try{
    for(const file of [rel,tags]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"query-peel-suggestions-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual(
        ["NeedsParensCast","NeedsCast","NeedsParens","Other","none","reverse","none"].map(k=>"core 2 strict_provenance_lints "+k));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

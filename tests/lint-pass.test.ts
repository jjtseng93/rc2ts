import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {rustTokens,hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {lintPass} from "../src/lint-pass";
import {buildProbe,auditProbe} from "./native-audit";

const caller=`
import {FunctionCastsAsInteger,FUNCTION_CASTS_AS_INTEGER} from "./rustc_lint/src/function_cast_as_integer";
import type {hir,LateContext} from "./rustc_lint/src/@function_cast_as_integer";

class Span {
  constructor(public start:number,public end:number){}
  hi(){return this.end;}
  with_lo(lo:number){return new Span(lo,this.end);}
  shrink_to_hi(){return new Span(this.end,this.end);}
}
const pass=new FunctionCastsAsInteger();
const first=pass.get_lints(),other=FunctionCastsAsInteger.lint_vec();
const repeated:typeof first=FunctionCastsAsInteger.lint_vec();
if(other===repeated||other[0]!==repeated[0])throw Error("static vector identity");
if(first===other||first.length!==1||first.pop()!==FUNCTION_CASTS_AS_INTEGER||other[0]!==FUNCTION_CASTS_AS_INTEGER||pass.get_lints().length!==1)throw Error("vector");
console.log(pass.name(),other[0].name,other[0].desc);
const from:hir.Expr={hir_id:2,span:new Span(1,5),kind:{tag:"Path"}};
const cast:hir.Expr={hir_id:3,span:new Span(1,12),kind:{Cast:[from,{span:new Span(9,12)}]}};
for(const input of ["FnPtr","FnDef"]){
  for(const output of ["FnDef","FnPtr","RawPtr","Int"]){
    let queried="",emitted=0;
    const cx:LateContext={
      typeck_results(){return {expr_ty(expr){queried+=String(expr.hir_id);return {kind(){return {tag:expr===from?input:output};}};}};},
      tcx:{emit_node_span_lint(lint,id,span,data){
        if(lint!==FUNCTION_CASTS_AS_INTEGER||id!==3||!(span instanceof Span)||span.start!==6||
            data.sugg.suggestion.hi()!==5||data.sugg.cast_to_ty.kind().tag!==output)throw Error("diagnostic");
        emitted++;
      }}
    };
    pass.check_expr(cx,from);
    pass.check_expr(cx,cast);
    console.log(input,output,queried,emitted);
  }
}
`;
test("visitor lint expansion resolves its own crate, propagates tags and preserves the checked spans",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/function_cast_as_integer.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-pass-")),out=join(dir,"out");
  try{
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file),resolveUse=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolveUse);
      expect(ts).not.toContain("static lint_vec");
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json");
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      const expected=["FunctionCastsAsInteger FUNCTION_CASTS_AS_INTEGER casting a function into an integer"];
      for(const from of ["FnPtr","FnDef"])for(const to of ["FnDef","FnPtr","RawPtr","Int"]){
        expected.push([from,to,to==="Int"?"32":"3",Number(from==="FnDef"&&to==="Int")].join(" "));
      }
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(expected.join("\n")+"\n");
      }
      const render=(text:string)=>lintPass(rustTokens(text),resolveUse.recordIndex!,resolveUse.compatPath??"@rc2ts/compat");
      const changed=render(source.replaceAll("cast_from_expr","origin").replaceAll("BytePos(1)","BytePos(4)")
        .replace("casting a function into an integer","轉型🦀"));
      expect(changed).toContain("轉型🦀");
      expect(changed).toContain("BytePos(origin.span.hi() + 4)");
      for(const [before,after] of [
        ["check_expr","check_ty"],["ty::FnPtr(..)","ty::Unknown(..)"],[".expr_ty(expr)",".expr_ty(cx)"],
        ["BytePos(1)","BytePos(-1)"],["hir::ExprKind::Cast","hir::ExprKind::Other"],
        ["cast_to_expr.span","cast_to_expr.invalid"],["[FUNCTION_CASTS_AS_INTEGER]","[OTHER]"],
        ["suggestion:","other:"],["cast_to_ty,","cast_from_expr,"],["emit_node_span_lint","emit_other_lint"],
        ["shrink_to_hi()","shrink_to_hi(1)"],["cast_from_expr.span.hi()","cx.span.hi()"],
      ]){
        expect(source).toContain(before);
        expect(render(source.replace(before,after)),after).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

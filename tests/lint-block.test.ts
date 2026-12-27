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

const caller=String.raw`
import {RedundantSemicolons as Pass,REDUNDANT_SEMICOLONS as lint} from "./rustc_lint/src/redundant_semicolon";
import {type RedundantSemicolonsDiag as Diagnostic} from "./rustc_lint/src/redundant_semicolon.imports";
import {StmtKind} from "./rustc_ast/src/ast.Block";
import type {Lint} from "./rustc_lint_defs/src/lib.Lint.pass";
class S{
 constructor(readonly _0:bigint){}
 to(end:S){return new S(this._0+end._0);}
 from_expansion(){return this._0===5n;}
}
class Cx {
 emit_span_lint(key:Lint,span:S,d:Diagnostic){console.log(key===lint,span._0,d.multiple,d.suggestion?.multiple_semicolons,d.suggestion?.span===span);}
}
const E=StmtKind.Empty,L=StmtKind.Let;
const stmt=(kind:StmtKind,n:bigint)=>({kind,span:new S(n)});
const block={stmts:{iter(){return [stmt(E,0n),stmt(L,1n),stmt(E,1n),stmt(E,2n),stmt(L,4n),stmt(E,5n),stmt(L,1n),stmt(E,7n)];}}};
const p=new Pass();
console.log(p.name(),p.get_lints()[0]===lint,Pass.lint_vec()[0]===lint);
p.check_block(new Cx(),block);
`;

test("early statement runs consume through &mut Option, including dummy and expansion spans",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/redundant_semicolon.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-block-")),out=join(dir,"out");
  try{
    let prev:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(prev)expect(ts).toBe(prev);
      prev=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json");
      for(const path of [target,target.replace(".ts",".imports.ts"),join(out,"rustc_ast/src/ast.Block.ts"),join(out,"rustc_lint_defs/src/lib.declare_lint.ts")]){
        const {causes,log}=auditProbe(dir,path,cfg);
        expect(causes,log).toBe(0);
      }
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("RedundantSemicolons true true\ntrue 3n true true true\ntrue 5n false undefined false\ntrue 7n false false true\n");
      }
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat");
      const renamed=render(source.replaceAll("stmt in block","instruction in block").replaceAll("stmt.","instruction.")
        .replaceAll("maybe_lint_redundant_semis","emit_run").replaceAll("seq","pending").replace("Warn,","Deny,"));
      expect(renamed).toContain("emit_run(cx, pending)");
      expect(renamed).toContain("instruction.kind === StmtKind.Empty");
      expect(renamed).toContain("Level.Deny");
      for(const [before,after] of [
        ["StmtKind::Empty","StmtKind::Let"],["seq.take()","seq.clone()"],["seq.0.to","seq.0.until"],
        ["rustc_span::DUMMY_SP","rustc_span::OTHER"],["&mut Option","&Option"],["multiple_semicolons:","unused:"],
        ["span.from_expansion()","span.is_dummy()"],["cx, &mut seq","cx, &mut other"]
      ])expect(render(source.replaceAll(before,after))).toBeUndefined();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

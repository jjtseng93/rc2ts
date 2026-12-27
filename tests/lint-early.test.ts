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
import {Precedence,AMBIGUOUS_NEGATIVE_LITERALS} from "./rustc_lint/src/precedence";
import {ExprKind,UnOp,LitKind,type Expr} from "rustc_ast/ast/@ExprKind.tags";
import type {EarlyContext} from "./rustc_lint/src/@precedence";
let trace="";
class Span {
  constructor(readonly key:string){}
  shrink_to_lo(){trace+=this.key+"<";return this;}
  shrink_to_hi(){trace+=this.key+">";return this;}
}
const pass=new Precedence();
for(let i=0;i<7;i++){
  const leaf:Expr={span:new Span("🦀"),kind:i===6?{tag:ExprKind.Dummy,op:null,operand:null,call:null,literal:null}:
    {tag:ExprKind.Lit,op:null,operand:null,call:null,literal:{kind:i===2?LitKind.Float:i===4?LitKind.Byte:LitKind.Integer}}};
  const call:Expr={span:new Span("c"),kind:{tag:ExprKind.MethodCall,op:null,operand:null,call:{receiver:leaf},literal:null}};
  const operand:Expr=i===0?leaf:i===2?{span:new Span("d"),kind:{tag:ExprKind.MethodCall,op:null,operand:null,call:{receiver:call},literal:null}}:call;
  const expr:Expr={span:new Span("-"),kind:{tag:ExprKind.Unary,op:i===3?UnOp.Not:UnOp.Neg,operand,call:null,literal:null}};
  const cx:EarlyContext={emit_span_lint(lint,span,diag){
    if(lint!==AMBIGUOUS_NEGATIVE_LITERALS||span!==expr.span||
       diag.negative_literal.start_span!==expr.span||diag.negative_literal.end_span!==leaf.span||
       diag.current_behavior.start_span!==operand.span||diag.current_behavior.end_span!==operand.span)throw Error("wrong span");
    trace+="!";
  }};
  pass.check_expr(cx,i===5?leaf:expr);
}
console.log(trace);
`;

test("early AST callbacks check tagged operands, receiver chains and nested suggestions",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/precedence.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-early-")),out=join(dir,"out");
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
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("-<🦀>c<c>!-<🦀>d<d>!\n");
      }
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat");
      const changed=render(source.replaceAll("operand","inner").replace("UnOp::Neg","UnOp::Not")
        .replace("LitKind::Integer","LitKind::Char"));
      expect(changed).toContain("UnOp.Not");
      expect(changed).toContain("LitKind.Char");
      expect(changed).toContain("let inner = expr.kind.operand");
      for(const [before,after] of [
        ["check_expr","check_ty"],["EarlyLintPass for","LateLintPass for"],
        ["UnOp::Neg","UnOp::Unknown"],["LitKind::Integer","LitKind::StrRaw"],
        ["let mut arg","let arg"],["arg = receiver","arg = operand"],["receiver, ..","unknown, .."],
        ["shrink_to_hi","invalid"],["expr.span,","arg.kind,"],["current_behavior:","invalid:"]
      ]){
        expect(source).toContain(before);
        expect(render(source.replace(before,after)),after).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

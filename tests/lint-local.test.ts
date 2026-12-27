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
import {UnitBindings, UNIT_BINDINGS} from "./rustc_lint/src/unit_bindings";
import type {crate} from "./rustc_lint/src/@unit_bindings";
import * as hir from "rustc_hir/hir/@tuple";
import {Option,Some,None} from "@rc2ts/compat";
if(!Option(None).is_none()||Option(Some(false)).is_none()||Option(Some(0)).is_none()||
    Option(Some("")).is_none()||Option(Some({tag:0,v0:null})).is_none())throw Error("presence");
const pass=new UnitBindings(),unit={},other={};
let trace="";
class Span { constructor(readonly expansion:boolean){} from_expansion(){trace+="s";return this.expansion;} }
for(let i=0;i<=10;i++){
  const span=new Span(i===0),label=new Span(false);
  const leaf:hir.Expr={kind:{tag:hir.ExprKind.Path,v0:null}};
  const pat:hir.LetStmt["pat"]={span:label,kind:{tag:hir.PatKind.Wild,v0:null}};
  const local:hir.LetStmt={
    span,hir_id:{},ty:i===5?{}:null,
    init:i===2?null:i===6||i===8?{kind:{tag:hir.ExprKind.Tup,v0:i===6?[]:[leaf]}}:leaf,
    pat:i===7||i===9?{span:label,kind:{tag:hir.PatKind.Tuple,v0:i===7?[]:[pat]}}:pat
  };
  const cx:crate.LateContext={
    tcx:{types:{unit}},
    typeck_results:i===1?null:{
      expr_ty(expr){if(expr!==local.init)throw Error("initializer");trace+="e";return i===3?other:unit;},
      node_type(id){if(id!==local.hir_id)throw Error("node");trace+="n";return i===4?other:unit;}
    },
    emit_span_lint(l,s,d){
      if(l!==UNIT_BINDINGS||s!==span||d.label!==label)throw Error("diagnostic");
      trace+="🦀";
    }
  };
  pass.check_local(cx,local);
  trace+=".";
}
console.log(trace);
`;

test("HIR guards evaluate type queries once and preserve nullable reference and tuple semantics",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/unit_bindings.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-local-")),out=join(dir,"out");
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
        expect(run.stdout.toString()).toBe("s.s.s.sen.sen.sen.sen.sen.sen🦀.sen🦀.sen🦀.\n");
      }
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat");
      const changed=render(source.replaceAll("tyck_results","checks").replaceAll("init_ty","actual"));
      expect(changed).toContain("let actual = checks.expr_ty(init)");
      expect(changed).toContain("actual === cx.tcx.types.unit");
      for(const [before,after] of [
        ["check_local","check_expr"],["Some(init)","Some(local)"],["Some(init)","None(init)"],
        ["expr_ty(init)","expr_ty(local)"],["node_type(local.hir_id)","node_type(local.pat)"],
        ["init_ty ==","local.ty =="],["ty.is_none()","span.is_none()"],["is_none()","is_none(1)"],
        ["Tup([])","Tup([x])"],["Tuple([], ..)","Tuple([])"],["Tup([])","Path([])"],
        ["local.pat.span","init.kind"],["label:","other:"],["!matches!","!other!"]
      ]){
        expect(source).toContain(before);
        expect(render(source.replace(before,after)),after).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

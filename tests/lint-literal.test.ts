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
import {InvalidFromUtf8 as Pass,INVALID_FROM_UTF8,INVALID_FROM_UTF8_UNCHECKED} from "./rustc_lint/src/invalid_from_utf8";
import {sym,type Spanned,type LateContext} from "./rustc_lint/src/invalid_from_utf8.imports";
import {ExprKind as X,type Expr} from "rustc_hir/hir/@Call";
import {LitKind as L} from "rustc_ast/ast/@LitKind";
import {ByteInputs} from "@rc2ts/compat";
const pass=new Pass();
console.log(pass.get_lints()[0]===INVALID_FROM_UTF8_UNCHECKED,Pass.lint_vec()[1]===INVALID_FROM_UTF8);
function literal(node:Spanned["node"]):Expr{return {kind:{tag:X.Lit,path:null,args:null,qpath:null,inner:null,array:null,literal:{node}},span:12,hir_id:0};}
const path:Expr={kind:{tag:X.Path,literal:null,path:null,args:null,inner:null,array:null,qpath:7},span:4,hir_id:5};
const prefix=TextEncoder.prototype.encode.call(new TextEncoder(),"🦀測");
for(let i=0;i<6;i++){
 const byte_sym={as_byte_str(){return i===1?prefix:new Uint8Array([...prefix,0xc0]);}};
 const values=[literal({tag:L.Byte,b:0,byte_sym:null,int:null}),literal({tag:L.Int,b:null,byte_sym:null,int:{get(){return i===4?1n:511n;}}})];
 const inner:Expr=i<3?literal({tag:L.ByteStr,b:null,byte_sym,int:null}):{kind:{tag:X.Array,literal:null,path:null,args:null,qpath:null,inner:null,array:new ByteInputs(values)},span:10,hir_id:4};
 const arg:Expr={kind:{tag:X.AddrOf,literal:null,path:null,args:null,qpath:null,array:null,inner},span:9,hir_id:8};
 const expr:Expr={kind:{tag:X.Call,literal:null,qpath:null,inner:null,array:null,path,args:[arg]},span:3,hir_id:2};
 const cx:LateContext={
  qpath_res(){return {opt_def_id(){return 0;}};},
  tcx:{get_diagnostic_name(){return i===5?"ignore":i===0?sym.str_from_utf8:sym.str_inherent_from_utf8_unchecked_mut;}},
  expr_or_init_with_outside_body(e){return e;},
  emit_span_lint(lint,span,d){console.log(i,lint===INVALID_FROM_UTF8,lint===INVALID_FROM_UTF8_UNCHECKED,span,d.tag,d.method,d.label,d.valid_up_to);}
 };
 pass.check_expr(cx,expr);
}
`;

test("multi-lint literal visitors preserve byte offsets for checked and unchecked UTF-8",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/invalid_from_utf8.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-literal-")),out=join(dir,"out");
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
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat",r);
      const swapped=render(source.replace("[INVALID_FROM_UTF8_UNCHECKED, INVALID_FROM_UTF8]","[INVALID_FROM_UTF8, INVALID_FROM_UTF8_UNCHECKED]")
        .replaceAll("diag_item","diagnostic").replaceAll("elements","bytes").replace("Deny,","Allow,"));
      expect(swapped).toContain("[INVALID_FROM_UTF8, INVALID_FROM_UTF8_UNCHECKED]");
      expect(swapped).toContain("as_str(diagnostic)");
      expect(swapped).toContain("std.str.from_utf8(bytes)");
      expect(swapped).toContain("Level.Allow");
      for(const [before,after] of [
        ["[INVALID_FROM_UTF8_UNCHECKED, INVALID_FROM_UTF8]","[INVALID_FROM_UTF8, INVALID_FROM_UTF8]"],
        ["sym::str_from_utf8,","sym::no_such_item,"],["as u8","as u16"],[".as_byte_str()",".wrong()"],
        ["{method}","{other}"],[".valid_up_to()",".invalid()"],["std::str::from_utf8(&elements)","unknown(&elements)"]
      ])expect(render(source.replace(before,after))).toBeUndefined();
    }
    const cfg=join(out,"tsconfig.json");
    for(const path of ["rustc_ast/src/ast.LitKind.ts","rustc_hir/src/hir.Call.ts",
      "rustc_lint/src/invalid_from_utf8.ts","rustc_lint/src/invalid_from_utf8.imports.ts"]){
      const {causes,log}=auditProbe(dir,join(out,path),cfg);
      expect(causes,log).toBe(0);
    }
    const entry=join(out,"caller.ts");
    await Bun.write(entry,caller);
    const {probe,causes,log}=buildProbe(dir,entry,cfg);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe([
        "true true","0 true false 3 1 std::str::from_utf8 12 7","2 false true 3 0 str::from_utf8_unchecked_mut 12 7",
        "3 false true 3 0 str::from_utf8_unchecked_mut 10 1",""
      ].join("\n"));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

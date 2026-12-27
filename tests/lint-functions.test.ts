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
import {EnumIntrinsicsNonEnums} from "./rustc_lint/src/enum_intrinsics_non_enums";
import type {hir,LateContext} from "./rustc_lint/src/@enum_intrinsics_non_enums";
const pass=new EnumIntrinsicsNonEnums(),record=EnumIntrinsicsNonEnums.lint_vec()[0];
const exprSpan={name:"測試"},argSpan={name:"🦀"};
const arg:hir.Expr={hir_id:1,kind:{tag:"Other"},span:argSpan};
const func:hir.Expr={hir_id:2,kind:{Path:["path"]},span:exprSpan};
const expr:hir.Expr={hir_id:3,kind:{Call:[func,[arg]]},span:exprSpan};
const other:hir.Expr={hir_id:4,kind:{Call:[arg,[]]},span:exprSpan};
for(const name of ["mem_discriminant","mem_variant_count","unknown",null,"none"]){
  for(const ty of ["enum","param","u32"]){
    let trace="";
    const value={is_enum(){trace+="e";return ty==="enum";},has_param(){trace+="p";return ty==="param";}};
    const cx:LateContext={
      qpath_res(path,id){
        if(path!=="path"||id!==2)throw Error("path");
        trace+="q";return {opt_def_id(){return name==="none"?null:0;}};
      },
      tcx:{get_diagnostic_name(id){if(id!==0)throw Error("id");trace+="n";return name;}},
      typeck_results(){return {node_args(id){if(id!==2)throw Error("id");trace+="a";
        return {type_at(i){if(i!==0)throw Error("index");return value;}};}}},
      emit_span_lint(lint,span,diagnostic){
        if(lint!==record||span!==exprSpan||diagnostic.ty_param!==value)throw Error("diagnostic");
        trace+=exprSpan.name;
        if("note" in diagnostic){if(diagnostic.note!==argSpan)throw Error("span");trace+=argSpan.name;}
      }
    };
    pass.check_expr(cx,arg);
    pass.check_expr(cx,other);
    pass.check_expr(cx,expr);
    console.log(trace);
  }
}
`;

test("local lint helpers keep privacy, symbol patterns, indexed HIR slices and diagnostics",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/enum_intrinsics_non_enums.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-local-fns-")),out=join(dir,"out");
  try{
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),dest=index.target(file),r=index.resolver(file,dest,()=>undefined,true);
      const ts=translate(source,dest,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).not.toContain("export const ENUM_INTRINSICS_NON_ENUMS");
      expect(ts).toContain("function is_non_enum(t: Ty): boolean");
      expect(ts).toContain("sym.mem_variant_count");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json");
      for(const name of [dest,dest.replace(/\.ts$/,".imports.ts")]){
        const {causes,log}=auditProbe(dir,name,cfg);
        expect(causes,log).toBe(0);
      }
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(["qnae","qnaep","qnaep測試🦀","qnae","qnaep","qnaep測試",
          "qn","qn","qn","qn","qn","qn","q","q","q",""].join("\n"));
      }
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat");
      const changed=render(source.replaceAll("func_expr","callee").replaceAll("args[0]","args[1]"));
      expect(changed).toContain("node_args(callee.hir_id)");
      expect(changed).toContain("args[1].span");
      for(const [before,after] of [["t.is_enum()","t.unknown()"],["args[0].span","args[0].hir_id"],
          ["Call(func, args)","Call(func)"],["ty_param, note: args_span","ty_param, note: ty_param"],
          ["t.has_param()","t.has_param(t)"],["cx.qpath_res(qpath","cx.qpath_res(func"],
          ["sym::mem_discriminant","sym::unknown_symbol"],["let Some(name)","let Some(def_id)"],
          ["is_non_enum(ty_param)","is_non_enum(cx)"]]){
        expect(source).toContain(before);
        expect(render(source.replace(before,after))).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);

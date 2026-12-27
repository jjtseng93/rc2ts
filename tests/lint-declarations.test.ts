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
import {CVoidReturns,C_VOID_RETURNS} from "./rustc_lint/src/c_void_returns";
import {ExternAbi,FnKind,hir,ResTag,ReturnTag,TyTag,ForeignTag,type LateContext} from "./rustc_lint/src/c_void_returns.imports";
import {LangItem} from "rustc_attr_ir/lang_items/@LangItem";
const pass=new CVoidReturns();
for(let i=0;i<6;i++){
 const cx:LateContext={
    tcx:{is_lang_item(id,lang){return id===0&&lang===LangItem.CVoid;}},
    qpath_res(_,id){return i===1?{tag:ResTag.Err,id:null}:{tag:ResTag.Def,id:id===0?0:42};},
    sess(){return {source_map(){return {span_extend_to_prev_char(sp,c,lines){return c===")"&&lines&&sp===1?2:3;}};}};},
    emit_span_lint(lint,span,d){console.log(i,lint===C_VOID_RETURNS,span,d.tag,d.suggestion);}
 };
 const ty:hir.Ty={hir_id:i===2?42:0,span:1,kind:i===3?{tag:TyTag.Never,path:null,pointer:null}:{tag:TyTag.Path,path:{},pointer:null}};
 const decl:hir.FnDecl={output:new hir.FnRetTy(i===4?{tag:ReturnTag.DefaultReturn,ty:null,span:1}:{tag:ReturnTag.Return,ty,span:null})};
 pass.check_fn(cx,i===5?{tag:FnKind.Closure,header:null}:{tag:FnKind.ItemFn,header:{abi:ExternAbi.Rust}},decl,{},0,0);
 pass.check_foreign_item(cx,{kind:i===5?{tag:ForeignTag.Type,sig:null}:{tag:ForeignTag.Fn,sig:{decl}}});
 pass.check_ty(cx,{hir_id:2,span:3,kind:{tag:TyTag.FnPtr,path:null,pointer:{abi:i===5?ExternAbi.Rust:ExternAbi.C,decl}}});
}
`;

test("late function visitors route real declaration and function-pointer ABI patterns through the same helper",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/c_void_returns.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-abi-")),out=join(dir,"out");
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
      const renamed=render(source.replaceAll("check_decl","visit_decl").replaceAll("fn_ptr_ty","pointer")
        .replaceAll("ExternAbi::Rust","ExternAbi::RustCold").replace("')', true","'🦀', false"));
      expect(renamed).toContain("visit_decl(cx, pointer.decl, pointer.abi !== ExternAbi.RustCold)");
      expect(renamed).toContain("hir.FnHeader({ abi: ExternAbi.RustCold })");
      expect(renamed).toContain('"🦀", false');
      for(const [before,after] of [
        ["check_ty(","check_item("],["check_fn(","check_expr("],["hir::AmbigArg>)","AmbigArg>)"],
        ["TyKind::FnPtr(","hir::Path("],["ExternAbi::Rust","ExternAbi::C"],["sig.decl, true","decl, true"],
        ["LangItem::CVoid","LangItem::NoSuchLangItem"],["span_extend_to_prev_char","unknown_method"],
        ["def_id) = cx.qpath_res","def_id) = cx.bad"]
      ])expect(render(source.replace(before,after))).toBeUndefined();
    }
    const cfg=join(out,"tsconfig.json");
    for(const path of ["rustc_attr_ir/src/lang_items.LangItem.ts",
      "rustc_lint/src/c_void_returns.ts","rustc_lint/src/c_void_returns.imports.ts"]){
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
        "0 true 1 CVoidReturn 2","0 true 1 ExternCVoidReturn 2","0 true 1 ExternCVoidReturn 2",
        "5 true 1 ExternCVoidReturn 2","5 true 1 CVoidReturn 2",""
      ].join("\n"));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

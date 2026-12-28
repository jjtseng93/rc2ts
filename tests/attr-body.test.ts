import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_builtin_macros/src/rustdoc_skip_body";
test("body expansion resolves token constructors, metadata and nested mutation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-"));
  try{
    const dep=join(dir,"thin-vec-0.2.21");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"pub struct ThinVec<T>(Vec<T>); impl<T> ThinVec<T> { pub const fn new()->ThinVec<T> { ThinVec(Vec::new()) } }");
    const index=moduleIndex(root,dir,hostCfg(),new Map(),undefined,[dep]);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8"),dest=index.target(file);
    const run=(s:string)=>translate(s,dest,index.resolver(file,dest,()=>undefined,true));
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const other=source.replaceAll("expand_macro","rewrite").replaceAll("Spacing::JointHidden","Spacing::Alone")
      .replace("use rustc_span::{Ident, Span, sym};","use rustc_span::Span; use rustc_span::{sym, Ident};")
      .replace("only be used on functions","套用在函式上 🦀");
    expect(run(other)).toContain("rewrite(cx, attr_path_sp, kind.node);");
    expect(run(other)).toContain("套用在函式上 🦀");
    expect(run(other)).toContain("DelimSpacing.new(Spacing.Alone, Spacing.Alone)");
    for(const [before,after] of [
      ["use thin_vec::ThinVec;","use other::ThinVec;"],["AssocItemKind::Fn","ItemKind::Fn"],
      ["AttrArgs::Delimited","AttrArgs::Other"],["sym::not","sym::no_such_symbol"],["Spacing::JointHidden","Spacing::Invalid"],
      ["TokenTree::token_alone","TokenStream::token_alone"],["fn_.body.take()","fn_.body.clone()"],
      ["cx.expr_block(old_body)","cx.expr_block(loop_expr)"],["cx.stmt_expr(old_body)","cx.stmt_expr(loop_expr)"],
      ["cx.block(sp, stmts)","cx.block(sp, old_body)"],["cx.dcx().struct_span_err","cx.dcx().span_err"]
    ]){
      expect(source).toContain(before);expect(()=>run(source.replace(before,after)),after).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("borrowed bodies and concrete parser token trees survive JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-consumer-"));
  try{
    for(const file of [rel,rel+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"attr-body-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "cfg doc","cfg doc","true 2 Loop true true 2 2","cfg not doc true true true","2"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

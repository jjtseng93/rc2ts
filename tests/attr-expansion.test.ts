import {test,expect} from "bun:test";
import {join,resolve} from "node:path";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {translationIndex} from "../src/main";
import {hostCfg,rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {attrExpansion} from "../src/attr-expansion";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const file=join(compiler,"rustc_builtin_macros/src/define_opaque.rs");
const source=readFileSync(file,"utf8");

test("walk each mutable receiver and validate every pattern, member, fallback and guard",()=>{
  for(const arch of ["arm64","x64"]){
    const index=translationIndex(compiler,join(root,"output"),hostCfg(arch));
    const target=index.target(file);
    const r=index.resolver(file,target,dep=>{
      const path=index.target(dep);
      if(existsSync(path))return readFileSync(path,"utf8");
    },true);
    const ts=translate(source,target,r);
    expect(readFileSync(target,"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    const emit=(s:string)=>attrExpansion(rustTokens(s,true),r.recordIndex!);
    const other=source.replace("fn expand","fn annotate")
      .replaceAll("ecx","context")
      .replace("expected list of type aliases","請提供型別別名🦀")
      .replaceAll("::Item(p)","::Item(bound)").replaceAll("p.kind","bound.kind")
      .replace(/(ast::ItemKind::Fn\(f\).*?,)(\s+)(ast::ItemKind::Const\(ct\).*?,)/,"$3$2$1");
    const changed=emit(other)!;
    expect(changed).toContain("export function annotate(");
    expect(changed).toContain('context.dcx().span_err(meta_item.span, "請提供型別別名🦀");');
    expect(changed).toContain("Item: ({ kind: bound })");
    expect(changed.indexOf("bound.Const ?")).toBeLessThan(changed.indexOf("bound.Fn ?"));
    for(const [before,after] of [
      ["ItemKind::Fn(f)","ItemKind::Missing(f)"],["AssocItem(i, _assoc_ctxt)","AssocItem(i)"],
      ["Some(&mut f.define_opaque)","Some(&mut ct.define_opaque)"],
      ["&mut ct.define_opaque","&mut ct.body"],["&mut p.kind","&mut s.kind"],
      ["&mut item","item"],["_ => None","_ => return"],["entry.span()","meta_item.span"],
      ["is_word()","is_list()"],[".clone()",".to_string()"],["DUMMY_NODE_ID, meta_item.path","5, meta_item.path"],
    ]){
      const bad=source.replace(before,after);
      expect(bad).not.toBe(source);
      expect(()=>emit(bad)).toThrow();
    }
    expect(emit(source.replace("use rustc_ast","use other_ast"))).toBeUndefined();
  }
},120_000);

test("mutations of borrowed declaration slots and ordered diagnostics in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-declaration-"));
  try{
    const entry=join(import.meta.dir,"attr-expansion-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90_000);

import {test,expect} from "bun:test";
import {join,resolve} from "node:path";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {parserExpansion} from "../src/parser-expansion";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const base=join(compiler,"rustc_builtin_macros/src");
test("parser-backed expanders follow the real parser, enum, diagnostic and dependency contracts",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-macro-dep-"));
  try {
    const dep=join(dir,"smallvec-1.16.6");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="smallvec"\nversion="1.16.6"\nedition="2024"\n');
    await Bun.write(join(dep,"src/lib.rs"),"pub struct SmallVec<A>(A); impl<A> SmallVec<A> {pub fn from_buf(buf: A) -> SmallVec<A> {SmallVec(buf)}}");
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(compiler,join(root,"output"),hostCfg(arch),undefined,undefined,[dep]);
      for(const name of ["iter","test_binder_constraints"]){
        const file=join(base,name+".rs"),target=index.target(file),source=readFileSync(file,"utf8");
        const r=index.resolver(file,target,module=>{
          const path=index.target(module);
          if(existsSync(path))return readFileSync(path,"utf8");
        },true);
        const ts=translate(source,target,r);
        expect(readFileSync(target,"utf8")).toEndWith(ts);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        const emit=(src:string)=>parserExpansion(rustTokens(src,true),r.recordIndex!);
        const changed=source.replace("fn expand","fn construct").replaceAll("tts: TokenStream","input: TokenStream")
          .replaceAll(", tts)",", input)").replace("from_tts(tts)","from_tts(input)")
          .replace("only plain closures allowed","限定一般閉包🦀").replace("CoroutineKind::Gen","CoroutineKind::Async")
          .replace("test_binder_constraints!","約束🦀!");
        const alt=emit(changed);
        expect(alt).toContain("export function construct(");
        expect(alt).toContain("input: TokenStream");
        expect(alt).toContain(name==="iter"?"限定一般閉包🦀":"約束🦀!");
        if(name==="iter")expect(alt).toContain("CoroutineKind.Async");
        const changes=name==="iter"?[
          ["CoroutineKind::Gen","CoroutineKind::Absent"],["marker.span","span"],["parse_expr()?","parse_expr()"],
          ["parse_closure(cx","parse_other(cx"],["closure_parser =","span ="]
        ]:[
          ["diagnostics::OnlyOneArgument","diagnostics::Missing"],["parse_test_binder_constraints","parse_expr"],
          ["p.token.span","span"],["SmallVec::from_buf([item])","SmallVec::new()"],["expr: None","expr: Some(item)"]
        ];
        for(const [before,after] of [...changes,["token::Eof","token::Comma"],["emit_err()","cancel()"]]){
          const bad=source.replace(before,after);
          expect(bad).not.toBe(source);
          expect(()=>emit(bad)).toThrow();
        }
        expect(emit(source.replace("use rustc_span","use other_span"))).toBeUndefined();
      }
    }
    // An import with the correct spelling alone cannot supply an ABI.
    const file=join(base,"test_binder_constraints.rs");
    const bare=moduleIndex(compiler,join(root,"output"),hostCfg());
    const r=bare.resolver(file,bare.target(file),()=>undefined,true);
    expect(()=>parserExpansion(rustTokens(readFileSync(file,"utf8"),true),r.recordIndex!)).toThrow();
  } finally {rmSync(dir,{recursive:true,force:true});}
},120_000);

test("mixed expression and item parser results forward spans, diagnostics and token errors",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-macro-calls-"));
  try{
    const entry=join(import.meta.dir,"parser-expansion-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90_000);

import {test,expect} from "bun:test";
import {join,resolve} from "node:path";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {translationIndex} from "../src/main";
import {hostCfg,rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {editionExpansion} from "../src/edition-expansion";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const file=join(compiler,"rustc_builtin_macros/src/edition_panic.rs");
const source=readFileSync(file,"utf8");
test("macro dispatch links the real edition enum and prefilled symbols in both target configurations",()=>{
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
    const alt=source.replaceAll("expand_panic","expand_routed").replaceAll("use_panic_2021","uses_alternate")
      .replace("sym::panic_2021","sym::panic_2015").replace("Edition::Edition2021","Edition::Edition2024");
    const changed=editionExpansion(rustTokens(alt,true),r.recordIndex!);
    expect(changed).toContain("export function expand_routed(");
    expect(changed).toContain("uses_alternate(sp) ? sym.panic_2015 : sym.panic_2015");
    expect(changed).toContain(">= Edition.Edition2024");
    for(const bad of [
      source.replace("sym::panic_2021","sym::missing"),
      source.replace("Edition::Edition2021","Edition::Missing"),
      source.replace("let mac =","let tts ="),
      source.replace("expn.call_site","expn.def_site"),
      source.replace("contains(&sym","starts_with(&sym"),
      source.replace("Delimiter::Parenthesis","Delimiter::Invisible"),
    ])expect(()=>editionExpansion(rustTokens(bad),r.recordIndex!)).toThrow();
    expect(editionExpansion(rustTokens(source.replace("use rustc_expand::base::*","use another::*")),r.recordIndex!)).toBeUndefined();
  }
},90_000);

test("both macro paths retain their AST token stream and traverse the original call-site chain",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-expansion-"));
  try{
    const entry=join(import.meta.dir,"edition-expansion-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90_000);

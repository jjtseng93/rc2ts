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
const rel="rustc_lint/src/macro_expr_fragment_specifier_2024_migration";
test("trace expansion, local boolean state and recursive callbacks in early token passes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-token-pass-"));
  try{
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const index=moduleIndex(root,dir,hostCfg(),new Map(),undefined,[dep]);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8"),dest=index.target(file);
    const run=(s:string)=>translate(s,dest,index.resolver(file,dest,()=>undefined,true));
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(source.replaceAll("prev_dollar","seen_prefix"))).toContain("if (seen_prefix &&");
    expect(run(source.replaceAll("check_tokens","scan_tokens"))).toContain("this.scan_tokens(");
    expect(run(source.replace("TokenKind::Colon","TokenKind::Dollar").replace("TokenKind::Dollar =>","TokenKind::Colon =>")))
      .toContain("case TokenKind.Colon:");
    for(const [before,after] of [
      ["use tracing::debug;","use unknown::debug;"],["prev_identifier = false;","prev_identifier = true;"],
      ["sym::expr","sym::unknown_fragment_name"],["TokenKind::NtIdent","TokenKind::Unknown"],["tokens.iter()","tokens.rev()"],
      ["self.check_tokens(cx, tts)","self.unknown(cx, tts)"],["Edition::Edition2024","Edition::Missing"],
      ["{prev_dollar}","{missing}"],["suggestion: token.span","unknown: token.span"],["mc.body.tokens","mc.tokens"]
    ]){
      expect(source).toContain(before);expect(()=>run(source.replace(before,after)),after).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("nested parser streams keep span identity, edition gates and trace events under JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-token-stream-"));
  try{
    for(const file of [rel,rel+".imports","rustc_error_messages/src/lib.labels.Token","rustc_span/src/lib.lexer"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-token-walker-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual(["EDITION_2024_EXPR_FRAGMENT_SPECIFIER true 1","20"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

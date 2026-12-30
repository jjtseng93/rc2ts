import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {as_bytes,ByteStr} from "../src/host-term";
import {implementationItems} from "../src/associated-impl-syntax";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const read=(name:string)=>readFileSync(join(import.meta.dir,"../compiler/rustc_errors/src/markdown",name+".rs"),"utf8");
const mod=read("mod"),parse=read("parse"),suite=read("tests/parse");
const core=`pub mod iter {
    pub mod sources {pub mod once {pub fn once<T>(value:T)->T{value}}}
    pub use sources::once::once;
}
pub mod str {pub mod converts {pub fn from_utf8(_b:&[u8])->&str{""}}pub use converts::from_utf8;}
pub mod mem {pub fn swap<T>(a:&mut T,b:&mut T){}}`;
const std="pub use core::{iter,mem,str};";
type Edits={mod?:string;parse?:string;suite?:string;std?:string;absent?:boolean;stale?:boolean};

async function fixture(dir:string,arch:string,edits:Edits={}){
  const root=join(dir,"src"),out=join(dir,"out"),sys=join(dir,"sys"),src=join(root,"app/src");
  for(const name of ["app","core","std"]){
    const pkg='[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2024"\n';
    await Bun.write(join(name==="app"?root:sys,name,"Cargo.toml"),pkg);
  }
  await Bun.write(join(sys,"core/src/lib.rs"),core);
  await Bun.write(join(sys,"std/src/lib.rs"),edits.std??std);
  await Bun.write(join(src,"lib.rs"),"pub mod guide;");
  const source=(edits.mod??mod).replace("mod parse;","mod scan;");
  const parser=(edits.parse??parse).replaceAll("crate::markdown","crate::guide");
  const file=(name:string)=>join(src,"guide",name+".rs");
  await Bun.write(file("mod"),source);
  await Bun.write(file("scan"),parser);
  await Bun.write(file("tests/parse"),edits.suite??suite);
  await Bun.write(file("term"),"");
  const index=moduleIndex(root,out,hostCfg(arch),new Map(),sys,[],undefined,undefined,undefined,{tests:true});
  const all=new Map<string,string>();
  function emit(name:string,input:string){
    const target=index.target(file(name)),r=index.resolver(file(name),target,f=>edits.absent?undefined:all.get(f),true);
    const ts=translate(input,target,r);
    all.set(file(name),ts);return ts;
  }
  const translated=emit("scan",parser);
  if(edits.stale)all.set(file("scan"),translated.replace("export function parse_heading","function parse_heading"));
  const tests=emit("tests/parse",edits.suite??suite);
  const main=index.target(file("tests/parse")),target=index.target(file("scan"));
  await Bun.write(target,translated);await Bun.write(main,tests);
  await index.writePaths(all);
  return {translated,tests,main,target,trees:join(out,"app/src/guide/mod.trees.ts"),config:join(out,"tsconfig.json")};
}

test("relocated recursive byte parser and all upstream examples run in JIT and AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-byte-parser-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {translated,tests,main,target,trees,config}=await fixture(join(dir,arch),arch);
      expect(similarity(parse,translated)).toBeGreaterThanOrEqual(.6);
      expect(similarity(suite,tests)).toBeGreaterThanOrEqual(.6);
      expect(tests.match(/^export function /gm)?.length).toBe(suite.match(/#\[test\]/g)?.length);
      for(const entry of [target,trees]){
        const audit=auditProbe(dir,entry,config);expect(audit.causes,audit.log).toBe(0);
      }
      const {probe,log,causes}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+config,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("parser follows renamed headers, fences, replacements, guards and break rules",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-parser-changes-"));
  try{
    const input=parse.replaceAll("parse_heading","scan_title").replaceAll("STK","CROSS")
      .replace('b"~~"','b"^^"').replace('":crab:", "🦀"','":tree:", "🌳"')
      .replace("(HorizontalRule, _)","(LineBreak, _) | (HorizontalRule, _)");
    const {translated,tests,target,trees,config}=await fixture(dir,"arm64",{parse:input,suite:suite.replaceAll("parse_heading","scan_title")});
    expect(translated).toContain("function scan_title");
    expect(translated).toContain('CROSS: Bytes = b("^^")');
    expect(tests).toContain("scan_title(");
    const main=join(dir,"probe.ts");
    await Bun.write(main,[
      "import { entrypoint } from "+JSON.stringify(target)+";",
      "import { MdStream } from "+JSON.stringify(trees)+";",
      'const stream = entrypoint("  ^^^^ ^^刪除^^ :tree: \\n [🌏][k]\\n[k]: docs  ");',
      'console.log(MdStream.debug(stream));',
      'if (!MdStream.eq(stream, MdStream.clone(stream))) throw Error("clone");',
    ].join("\n"));
    const cmd=Bun.spawnSync([process.execPath,"--tsconfig-override="+config,main],{cwd:dir});
    expect(cmd.exitCode,cmd.stderr.toString()).toBe(0);
    const text=cmd.stdout.toString();
    expect(text).toContain('Strikethrough("刪除")');
    expect(text).toContain('PlainText("🌳")');
    expect(text).toContain('Link { disp: "🌏", link: "docs" }');
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

test("no implicit parser, constructor, test API, or unverified library",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-parser-bad-"));
  try{
    for(const [i,bad] of ([
      {absent:true},{stale:true},
      {std:std.replace("iter,mem,str","iter,mem")+"pub mod str {pub fn from_utf8(){}}"},
      {mod:mod.replace("Heading(u8","Heading(u16")},
      {mod:mod.replace("lang: Option<&'a str>","lang: &'a str")},
      {parse:parse.replace("level > 6","level > 9")},
      {parse:parse.replace("idx + end_sep.len()","idx + 1")},
      {parse:parse.replace("BreakRule::Never","BreakRule::Optional")},
      {parse:parse.replace("get_indented_section(&buf[2..])","parse_to_newline(&buf[2..])")},
      {parse:parse.replace("#[cfg(test)]","fn extra(buf:&[u8])->(&[u8],&[u8]){parse_to_newline(buf)}\n#[cfg(test)]")},
      {parse:parse.replace("parse_heading(loop_buf)","unresolved(loop_buf)")},
      {suite:suite.replace('PO::TrimNoEsc','PO::Missing')},
      {suite:suite.replace("MdTree::Heading(1","MdTree::Heading(256")},
    ] satisfies Edits[]).entries()){
      await expect(fixture(join(dir,String(i)),"arm64",bad)).rejects.toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("parser identifies reordered syntax, helpers and call sites independently of spelling",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-moved-scanner-"));
  try{
    const end=parse.indexOf("#[cfg(test)]"),offsets:number[]=[];
    const row=rustTokens(parse.slice(0,end),false,offsets);
    const body=implementationItems(row,["struct","enum","type","fn","const"],false)!;
    const start=body.items[0].at;
    const chunks=body.items.map(({at},i)=>parse.slice(offsets[at],offsets[body.items[i+1]?.at]??end));
    const moved=parse.slice(0,offsets[start])+chunks.reverse().join("\n")+parse.slice(end);
    const rename=(s:string)=>s.replaceAll(/\bparse_heading\b/g,"read_title")
      .replaceAll(/\bparse_recursive\b/g,"recurse")
      .replaceAll(/\bget_indented_section\b/g,"indentation")
      .replaceAll(/\bparse_to_newline\b/g,"line_tail")
      .replaceAll(/\bBreakRule\b/g,"Spacing")
      .replaceAll(/\bParsed\b/g,"Extracted");
    const {translated,main,config}=await fixture(dir,"arm64",{parse:rename(moved),suite:rename(suite)});
    expect(translated).toContain("function recurse(");
    expect(translated).toContain("class Extracted");
    expect(translated).toContain("Spacing.Always");
    expect(translated.indexOf("function trim_extra_ws(")).toBeLessThan(translated.indexOf("function entrypoint("));
    expect(translated.indexOf("function entrypoint(")).toBeLessThan(translated.indexOf("const ANC_S:"));
    const result=Bun.spawnSync([process.execPath,"--tsconfig-override="+config,main],{cwd:dir});
    expect(result.exitCode,result.stderr.toString()).toBe(0);
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

test("UTF-8 split boundaries, ASCII whitespace and integer prefixes remain distinct",()=>{
  const buf=as_bytes("\ufeff🦀é");
  expect(buf.len()).toBe(9);
  expect(ByteStr.from_utf8(buf).unwrap()).toBe("\ufeff🦀é");
  expect(ByteStr.from_utf8(buf.slice(4)).ok()).toBeNull();
  expect(()=>ByteStr.from_utf8(buf.slice(4)).unwrap()).toThrow();
  expect(()=>buf.slice(11)).toThrow();
  expect(as_bytes("\v ").trim_ascii_start().len()).toBe(2);
  expect(ByteStr.trim("\u0085日本語\ufeff")).toBe("日本語\ufeff");
  expect(ByteStr.parse_u16("+65535")).toBe(65535);
  for(const bad of ["","-1","65536"," 2","1_2","１"])expect(ByteStr.parse_u16(bad)).toBeNull();
});

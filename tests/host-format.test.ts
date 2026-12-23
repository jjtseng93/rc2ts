import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {formattedEnum} from "../src/host-format";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const manifest=(name:string)=>'[package]\nname="'+name+'"\nversion="0.1.0"\nedition="2024"\n';
const source=readFileSync(join(import.meta.dir,"../compiler/rustc_span/src/edition.rs"),"utf8");

async function execute(dir:string,out:string,code:string,expected:string){
  const caller=join(out,"caller.ts");
  await Bun.write(caller,code);
  const {probe,causes,log}=buildProbe(dir,caller,join(out,"tsconfig.json"));
  expect(causes,log).toBe(0);
  for(const cmd of [[process.execPath,caller],[probe]]){
    const run=Bun.spawnSync(cmd,{cwd:dir,env:{PATH:dir,HOME:dir,TMPDIR:dir}});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(expected);
  }
}

test("unit enum ordering, Display and FromStr agree on all edition values",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-host-fmt-")),root=join(dir,"compiler"),out=join(dir,"out");
  const file=join(root,"app/src/edition.rs");
  try{
    await Bun.write(join(root,"macros/Cargo.toml"),manifest("rustc_macros")+'[lib]\nproc-macro=true\n');
    await Bun.write(join(root,"macros/src/lib.rs"),["BlobDecodable","Encodable","StableHash"].map((name,i)=>
      "#[proc_macro_derive("+name+")]\npub fn derive_"+i+"() {}").join("\n"));
    await Bun.write(join(root,"app/Cargo.toml"),manifest("demo")+'[dependencies]\nrustc_macros={path="../macros"}\n');
    await Bun.write(join(root,"app/src/lib.rs"),"pub mod edition;\n");
    await Bun.write(file,source);
    let prev:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file);
      const ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(prev)expect(ts).toBe(prev);
      prev=ts;
      expect(ts).toContain('import type { BlobDecodable, Encodable, StableHash }');
      expect(ts).toContain("/// The 2018 edition");
      expect(ts).toContain('return write(f, "{s}", s)');
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const {causes,log}=auditProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
    }
    await execute(dir,out,`
import { ALL_EDITIONS, DEFAULT_EDITION, LATEST_STABLE_EDITION, Display, as_str, from_str, lint_name, is_stable,
  is_rust_2015, at_least_rust_2018, at_least_rust_2021, at_least_rust_2024, at_least_edition_future } from "./app/src/edition";
import type {fmt,str} from "@rc2ts/compat";
class Sink{
  text="";
  constructor(readonly fail=false){}
  write_str(value:str):fmt.Result{
    if(this.fail)return {ok:false,error:Error("blocked")};
    this.text+=value;return {ok:true,value:undefined};
  }
}
for(const ed of ALL_EDITIONS){
  const text=as_str(ed),parsed=from_str(text);
  if(!parsed.ok||parsed.value!==ed)throw Error("round-trip");
  const output=new Sink(),bad=new Sink(true);
  if(!Display.fmt(ed,output).ok||output.text!==text||Display.fmt(ed,bad).ok)throw Error("fmt");
  console.log(text,lint_name(ed),is_stable(ed),is_rust_2015(ed),at_least_rust_2018(ed),at_least_rust_2021(ed),
    at_least_rust_2024(ed),at_least_edition_future(ed));
}
function checkError(input:str):boolean{
  const invalid=from_str(input);
  if(invalid.ok||invalid.error!==undefined)throw Error("invalid input accepted");
  return invalid.ok;
}
console.log(as_str(DEFAULT_EDITION),as_str(LATEST_STABLE_EDITION),checkError("🚲"));
`,`2015 rust_2015_compatibility true true false false false false
2018 rust_2018_compatibility true false true false false false
2021 rust_2021_compatibility true false true true false false
2024 rust_2024_compatibility true false true true true false
future edition_future_compatibility false false true true true true
2015 2024 false
`);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("aliased traits preserve Unicode captures and stop writing at the first error",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-host-fmt-alias-")),root=join(dir,"compiler"),out=join(dir,"out");
  const file=join(root,"demo/src/lib.rs");
  const input=source.replace("use std::fmt;","use std::fmt as text;").replaceAll("fmt::","text::")
    .replace("use std::str::FromStr;","use std::str::FromStr as Parse;").replace("impl FromStr","impl Parse")
    .replace(/^use rustc_macros::.*$/m,"").replace("Encodable, BlobDecodable, ","").replace("#[derive(StableHash)]","")
    .replaceAll("Edition","Release").replaceAll("as_str","description").replaceAll('"future"','"未來 ⚡️"')
    .replace('let s = self.description();\n        write!(f, "{s}")','write!(f, "🎐 {} 🌈", self.description())');
  try{
    await Bun.write(join(root,"demo/Cargo.toml"),manifest("demo"));
    async function candidate(src:string){
      await Bun.write(file,src);
      const index=moduleIndex(root,out,hostCfg()),target=index.target(file);
      const resolver=index.resolver(file,target,()=>undefined,true);
      return formattedEnum(rustTokens(src,"docs"),resolver,"@rc2ts/compat");
    }
    const ts=await candidate(input);
    expect(ts).toContain("fmt as text");
    expect(ts).toContain("FromStr as Parse");
    expect(similarity(input,ts!)).toBeGreaterThanOrEqual(.6);
    const index=moduleIndex(root,out,hostCfg());
    await Bun.write(index.target(file),ts!);
    await index.writePaths(new Map([[file,ts!]]));
    await execute(dir,out,`
import {Release,Display,description,from_str} from "./demo/src/lib";
import type {fmt,str} from "@rc2ts/compat";
class Sink{
  text="";
  constructor(readonly failAt:number,private calls=0){}
  write_str(value:str):fmt.Result {
    if(++this.calls===this.failAt)return {ok:false,error:Error("blocked")};
    this.text+=value;
    return {ok:true,value:undefined};
  }
}
function check(label:str){
  const sink=new Sink(0),parsed=from_str(label);
  if(!parsed.ok||description(parsed.value)!==label||!Display.fmt(parsed.value,sink).ok)throw Error("round-trip");
  console.log(sink.text);
}
check("未來 ⚡️");
const failed=new Sink(2);
if(Display.fmt(Release.ReleaseFuture,failed).ok||failed.text!=="🎐 ")throw Error("expected short write");
`,"🎐 未來 ⚡️ 🌈\n");
    const direct=input.replace('write!(f, "🎐 {} 🌈", self.description())','f.write_str(self.description())')
      .replace("Formatter<'_>","Formatter").replace("Result<Self, ()>","Result<Self, Self::Err>");
    expect(await candidate(direct)).toContain("return f.write_str(description(self));");
    for(const invalid of [
      input.replace("pub enum Release","enum Release"),
      input.replace("Copy, ","").replace("description(&self)","description(self)").replace("match *self","match self"),
      input.replace("is_rust_2015(self)","is_rust_2015(&self)"),
      input.replace("std::fmt","other::fmt"),
      input.replace("std::str","std::path"),
      input.replace(", PartialOrd",""),
      input.replace('Release::Release2015 => "2015"','Release::Release2021 => "2015"'),
      input.replace('Release::Release2018 => "2018",',""),
      input.replace("self.description()","self.unknown()"),
      input.replace("write!(f","write!(other"),
      input.replace("🎐 {}","🎐 {:?}"),
      input.replace("type Err = ()","type Err = bool"),
      input.replace('"2018" => Ok','"2015" => Ok'),
      input.replace("_ => Err(()),",""),
      input.replace("Ok(Release::Release2024)","Ok(Release::Unknown)"),
      input+"\nfn another() { unimplemented!(); }",
    ])expect(await candidate(invalid),invalid).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
test("a complete numeric enum replaces its projection only when the declared layout agrees",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ordinals-")),root=join(dir,"compiler"),out=join(dir,"output");
  const owner=join(root,"app/src/values.rs"),consumer=join(root,"app/src/lib.rs");
  try{
    await Bun.write(join(root,"app/Cargo.toml"),manifest("shapes"));
    await Bun.write(consumer,"pub mod values;\nuse values::Mood;\n");
    await Bun.write(owner,"pub enum Mood { Light, Dark = 7, Unset }");
    const index=moduleIndex(root,out);
    const resolve=(ts:string)=>{
      const resolver=index.resolver(consumer,index.target(consumer),dep=>dep===owner?ts:undefined,true);
      const ctx=resolver.recordIndex!();
      return ctx.typeImport(ctx.scope,["values","Mood"]);
    };
    const body="export enum Mood { Light, // 明亮 🌞\n Dark = 7, Unset, }";
    expect(resolve(body)).toBe("shapes::values::Mood");
    for(const wrong of [
      body.replace("7","6"),body.replace("Dark","Darkness"),
      "export enum Mood { Unset, Dark = 7, Light, }",
      "export const Mood = {Light:0,Dark:7,Unset:8};",
      "export namespace N { "+body+" }\nexport const Mood = N.Mood;",
      "/* "+body+" */\nexport const Mood = {};"
    ])expect(()=>resolve(wrong)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

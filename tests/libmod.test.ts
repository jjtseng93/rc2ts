import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {EarlyDiagCtxt,UnstableOptions} from "../src/host-api";
import {parse_native_libs} from "../output/rustc_session/src/config/native_libs";
import {NativeLibKind,NativeLibKindValue} from "../output/rustc_structures/src/native_lib_kind";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
const read=(path:string)=>readFileSync(join(root,path),"utf8");
const original=read("compiler/rustc_session/src/config/native_libs.rs");
const enums=read("compiler/rustc_structures/src/native_lib_kind.rs");
const options=`
macro_rules! flags {
    ($name:ident, $key:ident: $ty:ty = ($init:literal, $parse:ident, [$tracking:ident], $doc:literal),) => {
        pub struct $name {pub $key: $ty,}
        impl Default for $name {fn default()->Self{Self{$key:$init}}}
    };
}
flags! {UnstableOptions, unstable_options: bool = (false, parse_no_value, [TRACKED], "options"),}
pub mod args;`;
const fields=`use rustc_structures::NativeLibKind;
pub struct NativeLib {pub name:String,pub new_name:Option<String>,pub kind:NativeLibKind,pub verbatim:Option<bool>,}`;
const dependency="pub struct Matches;impl Matches{pub fn opt_strs(&self,name:&str)->Vec<String>{Vec::new()}}";

test("typed option parser follows imported definitions, tuple alternatives and diagnostic strings",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-modifiers-"));
  try{
    const src=join(dir,"src"),sys=join(dir,"sys"),out=join(dir,"out"),file=join(src,"driver/src/config/args.rs");
    async function pkg(base:string,name:string,code:string,extra="",version="1.0.0"){
      await Bun.write(join(base,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2024"\n'+extra);
      await Bun.write(join(base,"src/lib.rs"),code);
    }
    await pkg(join(sys,"core"),"core","");
    await pkg(join(sys,"std"),"std","");
    await pkg(join(src,"driver"),"driver",`
      pub mod config;pub mod utils;
      pub struct EarlyDiagCtxt;pub struct Message;
      impl From<&'static str> for Message{fn from(s:&'static str)->Self{Message}}
      impl From<String> for Message{fn from(s:String)->Self{Message}}
      impl EarlyDiagCtxt {pub fn early_fatal(&self,s:impl Into<Message>)->!{panic!()}}`,
      '[dependencies]\nrustc_structures={path="../kinds"}\nrustc_feature={path="../features"}\ngetopts="0.2.24"');
    const ext=join(dir,"getopts-0.2.24"),kinds=join(src,"kinds/src/native_lib_kind.rs");
    await pkg(join(src,"features"),"rustc_feature","pub enum UnstableFeatures{Allow} impl UnstableFeatures{pub fn is_nightly_build(&self)->bool{true}}");
    await pkg(join(src,"kinds"),"rustc_structures","pub mod native_lib_kind;pub use native_lib_kind::NativeLibKind;");
    async function build(rs=original,values=fields,tags=enums,opts=options,extApi=dependency,arch="arm64"){
      await pkg(ext,"getopts",extApi,"","0.2.24");
      await Bun.write(join(src,"driver/src/config.rs"),opts);
      await Bun.write(join(src,"driver/src/utils.rs"),values);
      await Bun.write(file,rs);
      await Bun.write(kinds,tags);
      const idx=moduleIndex(src,out,hostCfg(arch),new Map(),sys,[ext]),dest=idx.target(file);
      const ts=translate(rs,dest,idx.resolver(file,dest,f=>f===kinds?read("output/rustc_structures/src/native_lib_kind.ts"):undefined,true));
      await idx.writePaths(new Map([[file,ts],[kinds,read("output/rustc_structures/src/native_lib_kind.ts")]]));
      return ts;
    }
    for(const arch of ["arm64","x64"]){
      const ts=await build(original,fields,enums,options,dependency,arch);
      expect(similarity(original,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("export function parse_native_libs");
    }
    const custom=await build(original.replaceAll("parse_native_lib","parse_option")
      .replaceAll('"static"','"靜態"').replaceAll('"bundle"','"📦"').replace("must not be empty","不可空白 🌍"));
    expect(custom).toContain('case "靜態":');
    expect(custom).toContain('case "📦":');
    expect(custom).toContain('function parse_options(');
    expect(custom).toContain("不可空白 🌍");
    await expect(build(original,fields.replace("Option<bool>","Option<String>"))).rejects.toThrow();
    await expect(build(original,fields,enums.replace("bundle: Option<bool>","bundle: bool"))).rejects.toThrow();
    await expect(build(original,fields,enums.replace("WasmImportModule,","Extra, WasmImportModule,"))).rejects.toThrow("stale modifier payloads");
    await expect(build(original,fields,enums,options.replace("false","true"))).rejects.toThrow();
    await expect(build(original,fields,enums,options,dependency.replace("Vec<String>","Vec<bool>"))).rejects.toThrow();
    await expect(build(original.replace("Some(value)","Some(false)"))).rejects.toThrow();
    await expect(build(original.replace("split_at_checked(1)","split_at_checked(2)"))).rejects.toThrow();
    await expect(build(original.replace("assign_modifier(bundle)","assign_modifier(as_needed)"))).rejects.toThrow();
    await expect(build(original.replace("crate::utils","crate::missing"))).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

function parse(args:string[],enabled=false,nightly=false){
  return parse_native_libs(new EarlyDiagCtxt(),new UnstableOptions(false,enabled),
    {is_nightly_build(){return nightly;}},{opt_strs(key){expect(key).toBe("l");return args.slice();}});
}
test("a modification keeps the other enum fields, order, repeated names and empty aliases",()=>{
  expect(parse([])).toEqual([]);
  const libs=parse(["靜態","static:-bundle,+whole-archive,+export-symbols,-verbatim=🌍:","靜態",
    "framework:+as-needed=🦀:xyz","dylib:-as-needed=abc","link-arg=-Wl,x"],true);
  expect(libs.map(x=>x.name)).toEqual(["靜態","🌍","靜態","🦀","abc","-Wl,x"]);
  expect(libs.map(x=>x.new_name)).toEqual([null,"",null,"xyz",null,null]);
  expect(libs[1].verbatim).toBe(false);
  expect(libs[1].kind.value).toEqual({tag:NativeLibKind.Static,bundle:false,whole_archive:true,export_symbols:true});
  expect(libs[3].kind.value).toEqual({tag:NativeLibKind.Framework,as_needed:true});
  expect(libs[4].kind.value).toEqual({tag:NativeLibKind.Dylib,as_needed:false});
  expect(libs[5].kind.value).toEqual({tag:NativeLibKind.LinkArg});
  expect(libs.map(x=>x.kind.has_modifiers())).toEqual([false,true,false,true,true,false]);
  expect(libs.map(x=>x.has_modifiers())).toEqual([false,true,false,true,true,false]);
  expect(parse(["link-arg:-verbatim=x"],true)[0].has_modifiers()).toBe(true);
  libs[2].kind=new NativeLibKindValue({tag:NativeLibKind.RawDylib,as_needed:null});
  expect(libs[2].kind.is_dllimport()).toBe(true);
  expect(libs[0].kind.value.tag).toBe(NativeLibKind.Unspecified);
});

test("host diagnostics preserve failure priority and distinguish unstable compiler modes",()=>{
  for(const s of ["link-arg=x","framework:-as-needed=x","dylib:+as-needed=x"]){
    expect(()=>parse([s])).toThrow("only accepted on the nightly compiler");
    expect(()=>parse([s],false,true)).toThrow("the `-Z unstable-options` flag");
  }
  for(const [s,reason] of [
    ["=x","unknown library kind ``"],["🦀=x","unknown library kind `🦀`"],
    ["static=","library name must not be empty"],["static:🦀x=","invalid linking modifier syntax"],
    ["static:+bundle,=y","invalid linking modifier syntax"],["static:+=x","unknown linking modifier ``"],
    ["static:+🐈=x","unknown linking modifier `🐈`"],["dylib:-bundle=b","only compatible with `static`"],
    ["framework:+export-symbols=x","only compatible with `static`"],["static:-as-needed=x","only compatible with `dylib`"],
    ["static:-verbatim,+verbatim=x","multiple `verbatim`"],["static:-bundle,+bundle=x","multiple `bundle`"],
    ["dylib:-as-needed,-as-needed=x","multiple `as-needed`"],
  ])expect(()=>parse([s],true)).toThrow(reason);
});

test("real option callbacks and variant methods run in JIT and Native AOT",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-modifier-"));
  try{
    const entry="tests/libmod-aot.ts",built=buildProbe(tmp,entry);
    expect(built.causes,built.log.slice(-1200)).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[built.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("🌍 0 null true\n聯繫 1 false true\n🦀 3 null true\npass 4 null false\nno-kind 6 null false\n");
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60000);

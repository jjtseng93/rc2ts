import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {debug} from "../src/host-numbers";
import {auditProbe,buildProbe} from "./native-audit";

const model=`
macro_rules! states {
    ($name:ident) => {
        #[derive(Clone, Copy, Debug, PartialEq)]
        pub enum $name {
            Open,
            #[cfg(target_arch="aarch64")]
            Active,
            Closed,
        }
    }
}
states!(Status);
`;
const uses=`use crate::model::Status as State;
pub fn render(v:State)->String{format!("status={:?}", v)}
pub fn captured(v:&State)->String{format!("got {v:?}")}
`;
function setup(dir:string,arch:string,contents=model,source=uses){
  const app=join(dir,"app"),out=join(dir,arch),file=join(app,"src/consumer.rs");
  mkdirSync(join(app,"src"),{recursive:true});
  writeFileSync(join(app,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  writeFileSync(join(app,"src/lib.rs"),"pub mod model; pub mod consumer;");
  writeFileSync(join(app,"src/model.rs"),contents);
  writeFileSync(file,source);
  const index=moduleIndex(app,out,hostCfg(arch,"linux")),target=index.target(file);
  const r=index.resolver(file,target,()=>undefined,true);
  return {index,file,out,target,emit:()=>bodyModule(rustTokens(source,true),r.recordIndex!(),r)};
}
test("Debug reads verified expanded unit names after target selection",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-enum-input-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,index,out,target,emit}=setup(dir,arch),ts=emit();
      const size=arch==="arm64"?3:2;
      expect(ts).toContain("Status as State");
      expect(ts).toContain("debug(State, v, "+size+")");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {render,captured} from "./src/consumer";
import {Status} from "enum:sample::model::Status";
console.log(Status.Closed,render(Status.Closed),captured(Status.Open));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe((size-1)+" status=Closed got Open\n");
      }
    }
    expect(debug({0:"Open",1:"Closed",Open:0,Closed:1,id:()=>0,read:()=>1},1,2)).toBe("Closed");
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("an unknown Debug implementation, explicit discriminants or payloads need their own formatting",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-invalid-enum-input-"));
  try{
    for(const bad of [
      model.replace("Debug, ",""),
      model.replace("pub enum","enum"),
      model.replace("Open,","Open=7,"),
      model.replace("Open,","Open(u32),"),
      model.replace("pub enum","#[unknown] pub enum"),
      "pub trait Debug{}"+model,
    ])expect(setup(dir,"arm64",bad).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const media=`
use std::borrow::Cow;
type Name<T> = Cow<'static,T>;
macro_rules! content {
    ($name:ident) => {
        #[derive(Clone, Debug, PartialEq)]
        pub enum $name {
            PlainText, HyperText, Markdown, StyleSheet, JavaScript, WebAssembly,
            JsonDocument, XmlDocument, PdfDocument, ZipArchive, TarArchive,
            PngImage, JpegImage, SvgImage, WebpImage, Mp3Audio, WaveAudio,
            #[cfg(target_arch="aarch64")]
            HardwareVideo,
            WebmVideo,
            Other(Name<str>),
        }
    }
}
content!(MediaType);
#[derive(PartialEq)]
pub enum Level { Normal, Custom(u8) }
`;
const checks=`use crate::model::{MediaType as Media, Level};
pub fn plain(m:&Media)->bool{*m==Media::PlainText}
pub fn custom(m:&Media)->bool{matches!(m, Media::Other(_))}
pub fn video(m:&Media)->bool{(Media::WebmVideo)==(*m)}
pub fn other(m:&Media)->bool{m!=(&(Media::WebmVideo))}
pub fn image(m:&Media)->bool{matches!(m,Media::JpegImage|Media::PngImage)}
pub fn normal(v:&Level)->bool{*v==Level::Normal}`;
test("a final Cow payload uses the expanded provider's numeric tag, ordinary records retain string tags",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-media-input-"));
  try{
    for(const arch of ["arm64","x64"]){
      const match=`
pub fn compressed(m:&Media)->bool{
    match m {
        Media::PlainText | Media::HyperText | Media::Markdown | Media::StyleSheet |
        Media::JavaScript | Media::WebAssembly | Media::JsonDocument | Media::XmlDocument |
        Media::PdfDocument | Media::TarArchive => false,
        Media::ZipArchive | Media::PngImage | Media::JpegImage | Media::SvgImage |
        Media::WebpImage | Media::Mp3Audio | Media::WaveAudio |
        ${arch==="arm64"?"Media::HardwareVideo |":""} Media::WebmVideo => true,
        Media::Other(_) => false,
    }
}`;
      const {index,file,target,emit,out}=setup(dir,arch,media,checks+match),ts=emit();
      const tag=arch==="arm64"?19:18;
      expect(ts).toContain("MediaType as Media");
      expect(ts).toContain("type Media = Variant<typeof Media>;");
      expect(ts).toContain('typeof m !== "number" && m.tag === '+tag);
      expect(ts).toContain('.tag === "Normal"');
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {plain,video,other,custom,image,normal,compressed} from "./src/consumer";
import {MediaType} from "enum:sample::model::MediaType";
const extra=MediaType.Other("application/extra");
console.log(extra.tag,plain(MediaType.PlainText),plain(extra),video(MediaType.WebmVideo),other(MediaType.WebmVideo));
console.log(custom(extra),custom(MediaType.WebmVideo),image(MediaType.PngImage),image(extra));
console.log(compressed(MediaType.ZipArchive),compressed(extra));
console.log(normal({tag:"Normal"}),normal({tag:"Custom"}));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe(tag+" true false true false\ntrue false true false\ntrue false\ntrue false\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("mixed variants require the canonical Cow, discriminant order and a proven PartialEq",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-media-negative-"));
  try{
    for(const bad of [
      media.replace("Debug, PartialEq","Debug"),
      media.replace("use std::borrow::Cow;","pub struct Cow<'a,T>(&'a T);"),
      media.replace("type Name<T> = Cow<'static,T>;","type Name<T> = Box<T>;"),
      media.replace("Other(Name<str>),","Other(Name<str>), Later,"),
      media.replace("PlainText,","PlainText=7,"),
      media.replace("PngImage,","#[unknown] PngImage,"),
      media.replace("#[derive(PartialEq)]",""),
      "pub trait PartialEq{}"+media,
    ])expect(setup(dir,"arm64",bad,checks).emit).toThrow(SyntaxError);
    for(const bad of ["*m==Level::Normal","*m==Media::Other","*m==Media::NotDeclared","*m==*m"]){
      expect(setup(dir,"arm64",media,checks.replace("*m==Media::PlainText",bad)).emit).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

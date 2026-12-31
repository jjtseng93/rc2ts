import {test,expect} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,appendFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {collectionLibrary} from "./hash-package";
const derives="#[derive(Clone,Copy,Eq,PartialEq,Ord,PartialOrd,Debug)]";
const model=`
use std::collections::BTreeMap;
use std::borrow::Cow;
pub type Text<T> = Cow<'static,T>;
${derives}
pub enum Direction { Inbound, Outbound }
${derives}
pub enum Priority { Normal, Urgent }
${derives}
pub enum Channel {
    Network(Direction,Priority),
    Local(Direction),
    Maintenance,
    Diagnostics,
}
pub type Addresses=BTreeMap<Channel,Vec<Text<str>>>;
pub struct RetryStrategy {
    pub initial_delay_millis: u32,
    pub maximum_delay_millis: u32,
    pub maximum_retry_attempts: u32,
    pub retry_on_network_failure: bool,
}
pub struct DeliveryOptions {
    pub connection_timeout_millis: u32,
    pub acknowledgement_timeout_millis: u32,
    pub maximum_payload_bytes: u32,
    pub require_acknowledgement: bool,
    pub retry_strategy: RetryStrategy,
}
pub struct Router {
    pub delivery_options: DeliveryOptions,
    pub active: Channel,
    pub service_name: Text<str>,
    pub addresses: Addresses,
    pub requested_priorities: Text<[Priority]>,
    pub allowed_priorities: Text<[Priority]>,
}
`;
const consumer=`
use crate::model::{Router,Channel,Direction,Priority};
pub fn covered(r:&Router)->bool{
    for (&channel,values) in &r.addresses {
        if values.is_empty(){ return false; }
        if matches!(channel,Channel::Network(..)) {
            if let Some(available)=r.addresses.get(&Channel::Maintenance){
                for item in values {
                    if let Some(suffix)=item.strip_prefix("網:"){
                        if !available.iter().any(|a|a==suffix){ return false; }
                    }
                }
            }
        }
    }
    true
}
pub fn accepts(r:&Router)->bool{
    r.service_name=="網路" && r.requested_priorities<=r.allowed_priorities
}
pub fn limits(r:&Router)->bool{
    let options=&r.delivery_options;
    let retry=&options.retry_strategy;
    options.maximum_payload_bytes>0
        && options.connection_timeout_millis>0
        && (!options.require_acknowledgement || options.acknowledgement_timeout_millis>0)
        && (!retry.retry_on_network_failure || (retry.maximum_retry_attempts>0
            && retry.initial_delay_millis<=retry.maximum_delay_millis))
}
pub fn active(r:&Router)->bool{
    matches!(r.active,Channel::Network(Direction::Inbound,_)|Channel::Local(_))
}
pub fn matches_key(r:&Router,key:Channel)->bool{
    r.active==key
}
pub fn lookup(r:&Router)->bool{
    r.addresses.contains_key(&Channel::Network(Direction::Inbound,Priority::Normal))
}
pub fn same(r:&Router)->bool{
    r.addresses.get(&Channel::Maintenance)==r.addresses.get(&Channel::Diagnostics)
}
`;
async function fixture(dir:string,source:string,input=model,arch="arm64"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  writeFileSync(join(src,"lib.rs"),"pub mod model; pub mod consumer;");
  writeFileSync(join(src,"model.rs"),input);
  const file=join(src,"consumer.rs");writeFileSync(file,source);
  const lib=await collectionLibrary(dir);
  appendFileSync(join(lib,"alloc/src/lib.rs"),"pub mod borrow {pub enum Cow<'a,T>{ Borrowed(&'a T), Owned(T) }}");
  appendFileSync(join(lib,"std/src/lib.rs"),"pub mod borrow {pub use alloc::borrow::Cow;}");
  appendFileSync(join(lib,"core/src/lib.rs"),`pub mod fmt {
    pub type Result=core::result::Result<(),Error>;
    pub struct Error;
    pub struct Formatter<'a>{out:&'a mut String}
    pub trait Display {fn fmt(&self,f:&mut Formatter<'_>)->Result;}
  }`);
  appendFileSync(join(lib,"std/src/lib.rs"),"pub use core::fmt;");
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),lib),target=idx.target(file);
  const r=idx.resolver(file,target,()=>undefined,true),ctx=r.recordIndex!();
  const ts=bodyModule(rustTokens(source,true),ctx,r);
  return {idx,out,file,target,ts};
}
const init=`import {covered,accepts,limits,active,matches_key,lookup,same} from "./src/consumer";
import {type Router,Addresses,Direction,Priority,Channel,Text} from "sample/model/@Router";
const addresses=Addresses.new<Channel,string[]>();
const router:Router={
    active:Channel.Network(Direction.Inbound,Priority.Normal),
    service_name:Text.Owned("網路"),
    addresses,
    requested_priorities:[Priority.Normal,Priority.Urgent],
    allowed_priorities:[Priority.Urgent],
    delivery_options:{
        connection_timeout_millis:50,acknowledgement_timeout_millis:20,
        maximum_payload_bytes:400,require_acknowledgement:true,
        retry_strategy:{
            initial_delay_millis:2,maximum_delay_millis:5,
            maximum_retry_attempts:3,retry_on_network_failure:true,
        },
    },
};
`;
const entry=init+`addresses.insert(Channel.Network(Direction.Inbound,Priority.Normal),["host"]);
addresses.insert(Channel.Diagnostics,["a","b"]);
addresses.insert(Channel.Maintenance,["a","b"]);
console.log(accepts(router),limits(router),active(router),lookup(router),same(router));
console.log(matches_key(router,Channel.Network(Direction.Inbound,Priority.Normal)),
    matches_key(router,Channel.Network(Direction.Inbound,Priority.Urgent)));
router.active=Channel.Local(Direction.Outbound);
router.requested_priorities=[Priority.Urgent,Priority.Normal];
router.delivery_options.retry_strategy.initial_delay_millis=10;
addresses.insert(Channel.Diagnostics,["b","a"]);
console.log(accepts(router),limits(router),active(router),same(router));
router.active=Channel.Diagnostics;
addresses.remove(Channel.Diagnostics);
console.log(active(router),matches_key(router,Channel.Maintenance),same(router));
addresses.remove(Channel.Maintenance);
console.log(same(router));
console.log(covered(router));
addresses.insert(Channel.Network(Direction.Inbound,Priority.Normal),["網:主機","網:備份"]);
addresses.insert(Channel.Maintenance,["主機"]);
console.log(covered(router));
addresses.insert(Channel.Maintenance,["備份","主機"]);
console.log(covered(router));
addresses.insert(Channel.Maintenance,[]);
console.log(covered(router));
addresses.clear();
console.log(covered(router));
`;
test("ordered keys and field aliases share the original record family's constructor layout",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ordered-keys-"));
  try{
    for(const arch of ["arm64","x64"]){
      const names=arch==="arm64"?["Channel","Direction","Priority"]:["Route","Flow","Rank"];
      const input=consumer.replaceAll("Channel",names[0]).replaceAll("Direction",names[1])
        .replaceAll("Priority",names[2]).replace("Route,Flow,Rank","Channel as Route,Direction as Flow,Priority as Rank");
      const {idx,out,file,target,ts}=await fixture(dir,input,model,arch);
      expect(ts).toContain('from "sample/model/@Router"');
      expect(ts).toContain('.v0 === '+names[1]+'.Inbound');
      expect(ts).toContain(names[0]+".Network("+names[1]+".Inbound, "+names[2]+".Normal)");
      await Bun.write(target,ts);await idx.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      const declarations=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(declarations).toContain("BTreeMap<Channel, Vec<string>>");
      // Empty producer and nonempty producer must both retain the two
      // distinct slot types across the ordered map iterator boundary.
      await Bun.write(main,init+"console.log(covered(router));");
      expect(auditProbe(dir,main,cfg).causes).toBe(0);
      await Bun.write(main,entry);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("true true true true true\ntrue false\nfalse false true false\nfalse false false\ntrue\ntrue\nfalse\ntrue\nfalse\ntrue\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("derived Ord must be proved at the enum and every nested key",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ordered-reject-"));
  try{
    for(const bad of [
      model.replace(derives,derives.replace(",Ord","")),
      model.replace(derives,derives.replace(",Copy","")),
      model.replace(derives+"\npub enum Channel",derives.replace(",Ord","")+"\npub enum Channel"),
      model.replace("Network(Direction,Priority)","Network(Direction,u32)"),
      model.replace("Maintenance,","Maintenance=15,"),
      "pub trait Ord {}"+model,
      model.replace("Cow<'static,T>","Vec<T>"),
    ])await expect(fixture(dir,consumer,bad)).rejects.toThrow();
    await expect(fixture(dir,consumer.replace("Priority::Normal","Direction::Inbound"))).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("reading a checked field does not require an unrelated map's complete record schema",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-independent-input-"));
  try{
    const input=`use std::collections::BTreeMap;
pub type Code=u32;
pub struct Settings {
    pub codes: BTreeMap<String, Vec<u32>>,
    pub handler: fn(u32) -> u32,
    pub token: Code,
}`;
    const read=`use crate::model::{Settings,Code};
pub fn read(s:&Settings)->&Code { &s.token }`;
    const {ts}=await fixture(dir,read,input);
    expect(ts).toContain("return s.token;");
    expect(ts).not.toContain("handler");
    await expect(fixture(dir,read.replace("s.token","s.missing"),input)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const descriptions=`
macro_rules! media {
    ($name:ident) => {
        #[derive(Clone, Debug, PartialEq)]
        pub enum $name {
            PlainText, HyperText, Markdown, StyleSheet, JavaScript, WebAssembly,
            JsonDocument, XmlDocument, PdfDocument, ZipArchive, TarArchive,
            PngImage, JpegImage, SvgImage, WebpImage, Mp3Audio, WaveAudio,
            WebmVideo, Other(Text<str>),
        }
        impl $name {
            pub fn label(&self)->&str {
                match self {
                    Self::PlainText=>"text/plain",
                    Self::HyperText=>"text/html",
                    Self::Markdown=>"text/markdown",
                    Self::StyleSheet=>"text/css",
                    Self::JavaScript=>"text/javascript",
                    Self::WebAssembly=>"application/wasm",
                    Self::JsonDocument=>"application/json",
                    Self::XmlDocument=>"application/xml",
                    Self::PdfDocument=>"application/pdf",
                    Self::ZipArchive=>"application/zip",
                    Self::TarArchive=>"application/x-tar",
                    Self::PngImage=>"image/png",
                    Self::JpegImage=>"image/jpeg",
                    Self::SvgImage=>"image/svg+xml",
                    Self::WebpImage=>"image/webp",
                    Self::Mp3Audio=>"audio/mpeg",
                    Self::WaveAudio=>"audio/wav",
                    Self::WebmVideo=>"video/webm",
                    Self::Other(text)=>text.as_ref(),
                }
            }
        }
        impl std::fmt::Display for $name {
            fn fmt(&self,w:&mut std::fmt::Formatter<'_>)->std::fmt::Result{
                w.write_str(self.label())
            }
        }
    };
}
media!(MediaType);
pub struct Source {pub media:MediaType}
impl Source {
    pub fn selected(&self)->&MediaType { &self.media }
}
`+model.replace("pub struct Router {","pub struct Router { pub media: MediaType,");
const renderer=consumer+`
use crate::model::MediaType as Kind;
use crate::model::Source;
pub fn allows(s:&Source,p:Option<Priority>,d:Direction)->bool {
    matches!((s.selected(),p,d),
        (Kind::JsonDocument|Kind::SvgImage,Some(Priority::Urgent),Direction::Outbound) |
        (Kind::Other(_),None|Some(Priority::Normal),Direction::Inbound|Direction::Outbound))
}
pub fn tagged(m:Option<Kind>,d:Direction)->bool {
    matches!((m,d),(Some(Kind::Other(_)),Direction::Inbound))
}
pub fn label(r:&Router)->String { format!("{}",r.media) }
pub fn content_type(r:&Router,p:Option<Priority>)->String {
    if matches!(r.media,Kind::Other(_)) {
        format!("custom {} {:?}",r.media,p)
    }else{
        format!("{} {:?}",r.media,p)
    }
}
`;
test("Display borrows text from the verified forwarded method, Debug uses the selected enum",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-enum-display-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=await fixture(dir,renderer,descriptions,arch);
      expect(ts).toContain("Kind_label(r.media)");
      expect(ts).toContain("matches(r.media, Kind.Other)");
      expect(ts).toContain("[None, Some(Priority.Normal)]");
      expect(ts).toContain("matches_tuple(");
      await Bun.write(target,ts);await idx.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      const caller=entry.slice(0,entry.indexOf("console.log("))
        .replace("accepts,","content_type,label,allows,tagged,").replace("type Router,","type Router,MediaType,")
        .replace("active:Channel.","media:MediaType.SvgImage,active:Channel.");
      await Bun.write(main,caller+`
class Message {
    reads=0;
    selected(){this.reads++;return router.media;}
}
const source=new Message();
console.log(allows(source,Priority.Urgent,Direction.Outbound),allows(source,null,Direction.Outbound),source.reads);
console.log(content_type(router,Priority.Urgent));
router.media=MediaType.Other("納品🫶");
console.log(allows(source,Priority.Normal,Direction.Inbound),allows(source,null,Direction.Outbound),source.reads);
console.log(tagged(router.media,Direction.Inbound),tagged(null,Direction.Inbound),tagged(MediaType.PngImage,Direction.Inbound));
console.log(content_type(router,null),label(router));
router.media=MediaType.PlainText;
console.log(content_type(router,Priority.Normal));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("true false 2\nimage/svg+xml Some(Urgent)\ntrue true 4\ntrue false false\ncustom 納品🫶 None 納品🫶\ntext/plain Some(Normal)\n");
      }
    }
    await expect(fixture(dir,renderer.replace("Some(Priority::Urgent)","Some(Direction::Inbound)"),descriptions)).rejects.toThrow();
    await expect(fixture(dir,renderer.replace("Kind::Other(_)","Kind::Other(_,_)"),descriptions)).rejects.toThrow();
    const method=descriptions.slice(descriptions.indexOf("impl $name"),descriptions.indexOf("impl std::fmt::Display"));
    for(const bad of [
      descriptions.replace(method,"")+method.replace("$name","MediaType"),
      descriptions.replace("w.write_str(self.label())",'w.write_str("unrelated")'),
      descriptions.replace("Self::Markdown=>","Self::PlainText=>"),
      descriptions.replace("=>text.as_ref()",'=>"other"'),
      descriptions.replace("fn label","fn different"),
    ])await expect(fixture(dir,renderer,bad)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

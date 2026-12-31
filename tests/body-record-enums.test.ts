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
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),lib),target=idx.target(file);
  const r=idx.resolver(file,target,()=>undefined,true),ctx=r.recordIndex!();
  const ts=bodyModule(rustTokens(source,true),ctx,r);
  return {idx,out,file,target,ts};
}
const entry=`import {accepts,limits,active,matches_key,lookup,same} from "./src/consumer";
import {type Router,Addresses,Direction,Priority,Channel,Text} from "sample/model/@Router";
const addresses=Addresses.new<Channel,string[]>();
addresses.insert(Channel.Network(Direction.Inbound,Priority.Normal),["host"]);
addresses.insert(Channel.Diagnostics,["a","b"]);
addresses.insert(Channel.Maintenance,["a","b"]);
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
      await Bun.write(main,entry);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("true true true true true\ntrue false\nfalse false true false\nfalse false false\ntrue\n");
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

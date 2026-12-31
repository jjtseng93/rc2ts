import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const source=`
#[derive(Default)]
pub struct Data { pub total:i32, pub word:String }
pub struct Holder<O> { pub value: O }
pub struct Entry<O> { pub handler:Holder<O>, pub key:&'static str }
impl<O: Default+'static> Holder<O> {
    fn fresh() -> Self { Self { value: O::default() } }
    fn reset(&mut self) { self.value = O::default(); }
    fn eval<Parent:'static>(&self,c:fn(&mut Parent)->&mut O,input:&mut Parent) { c(input); }
    fn run<S: Default+'static>(&mut self, other:Holder<S>, field:fn(&mut O)->&mut S){
        other.eval(field,&mut self.value);
    }
}
pub fn make<T:Default>() -> T { Default::default() }
pub fn number()->u32{ make() }
pub fn defaults()->(bool,Option<i32>,[u8;3]){
    (Default::default(),Default::default(),Default::default())
}
pub fn entries()->Vec<String>{
    let mut items:Vec<String>=Default::default();
    items.push(String::from("🌳"));
    items
}
pub fn build()->Holder<Data>{Holder::fresh()}
pub fn blank()->Data{make()}
pub fn clear(h:&mut Holder<Data>){h.reset();}
pub fn update<O>(handler:Holder<O>)->Holder<O>{
    let entry=Entry{handler,key:"data"};
    entry.handler
}
pub fn is_option(s:String,other:&str)->bool{s=="--help"||other==s}
pub fn read<I:Iterator<Item=String>>(it:&mut I)->Option<String>{it.next()}
pub fn twice<I:Iterator<Item=String>>(mut it:I)->Option<String>{read(&mut it);read(&mut it)}
pub fn next(a:String,b:String)->Option<String>{twice([a,b].into_iter())}
`;
const runner=`
import * as api from "./lib";
if(api.number()!==0)throw Error("number");
const [flag,opt,zeros]=api.defaults();
if(flag||opt!==null||zeros.join(",")!=="0,0,0"||api.entries().join()!=="🌳")throw Error("defaults");
const t=api.build(),x=api.blank(),prev=t.value;
t.value.total=91;t.value.word="狀態";
if(x.total!==0||x.word!==""||api.update(t)!==t)throw Error("freshness");
api.clear(t);
if(t.value.total!==0||t.value.word!==""||prev.total!==91)throw Error("default");
if(!api.is_option("--help","")||!api.is_option("🦀","🦀")||api.is_option("x","y"))throw Error("equality");
if(api.next("🦀","界")!=="界")throw Error("cursor");
`;
async function setup(dir:string,arch:string){
  const root=join(dir,"app"),out=join(dir,arch),file=join(root,"src/lib.rs");
  await Bun.write(join(root,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(file,source);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),target=index.target(file);
  const resolver=index.resolver(file,target,()=>undefined,true);
  const emit=(rs:string)=>bodyModule(rustTokens(rs,true),resolver.recordIndex!(),resolver);
  return {file,out,emit,index,target};
}
test("generic Default uses a checked factory and borrowed Iterator arguments retain their identity",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-default-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,out,emit,index,target}=await setup(dir,arch);
      const ts=emit(source);
      const equivalent=source
        .replace("impl<O: Default+'static> Holder<O>","impl<O> Holder<O> where O:Default, O:'static")
        .replace("fn make<T:Default>() -> T","fn make<T>() -> T where T:Default")
        .replace("fn read<I:Iterator<Item=String>>(it:&mut I)->Option<String>",
          "fn read<I>(it:&mut I)->Option<String> where I:Iterator<Item=String>");
      expect(emit(equivalent)).toBe(ts);
      expect(ts).toContain("$defaultO()");
      expect(ts).toContain("make(Data.default)");
      expect(ts).toContain("Holder.fresh(Data.default)");
      expect(ts).toContain("read(it)");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      await Bun.write(main,runner);
      const check=auditProbe(dir,target,config);
      expect(check.causes,check.log).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
    const {emit}=await setup(dir,"arm64");
    for(const bad of [
      "pub struct Plain{pub value:u8} pub fn bad()->Plain{make()}",
      "pub fn bad<T>()->T{make()}",
      "pub fn bad<T>()->T where T:Default,T:Missing {make()}",
      "pub fn bad<T>()->T where T:Default,T::Item:Default {make()}",
      "pub fn bad<T>()->T where T:Default,for<'a> T:Foo<'a> {make()}",
      "pub fn bad<T>()->T where T:Default,U:Default {make()}",
      "pub fn bad<T>(v:T)->T where T:Copy{v} pub fn test(s:String)->String{bad(s)}",
      "pub fn leak<T:'static>(v:T)->T {v} pub fn bad<'a>(x:&'a str)->&'a str{leak(x)}",
      "pub fn wrong<I:Iterator<Item=String>>(it:&I)->Option<String>{read(it)}",
      "pub fn wrong<I:Iterator<Item=String>>(it:I)->Option<String>{read(it)}",
      "pub fn wrong<I:Iterator<Item=u32>>(it:&mut I)->Option<String>{read(it)}",
      "pub fn bad(s:String,n:u32)->bool{s==n}",
      "pub struct Pair<T>{x:T,y:T} fn bad(){let pair=Pair{x:1u32,y:false};}",
    ])expect(()=>emit(source+bad)).toThrow();
    expect(()=>emit("pub trait Default {}"+source)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

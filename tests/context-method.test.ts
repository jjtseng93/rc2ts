import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ContextCatalog} from "../src/context-catalog";
import {contextMethod} from "../src/context-method";
import {moduleIndex} from "../src/modules";
import {show} from "../src/body-values";
import {hostCfg} from "../src/rust";

const contract=`use crate::parts::{Frame as Target, Gauge};
pub trait Label { fn serial(&self) -> u64; }
pub trait Fleet { type Wheel: Label; }
pub trait Driver<'op,'g>: Fleet {
    fn measure(&mut self, gauge: Gauge<'g>) -> Self::Wheel;
    fn inspect(&mut self, gauge: Gauge<'g>) {
        let wheel = Target::read(self,gauge);
    }
}`;
const parts=`use crate::machine::{Driver as Reader, Label};
pub struct Gauge<'r> { pub pulse: &'r u64 }
pub struct Frame<'r,W> { pub wheel: W, pub gauge: Gauge<'r> }
impl<'a,'r,W:Label> Frame<'r,W> {
    pub fn read<B:Reader<'a,'r,Wheel=W>>(driver:&mut B,gauge:Gauge<'r>)->Self {
        Frame { wheel: driver.measure(gauge), gauge }
    }
    fn private<B:Reader<'a,'r,Wheel=W>>(driver:&mut B,gauge:Gauge<'r>)->Self {
        Self::read(driver,gauge)
    }
}`;
async function example(dir:string,driver=contract,structure=parts,trait="Driver",slot="Wheel",item="Gauge"){
  const input=join(dir,"input"),base=join(input,"garage"),file=join(base,"src/machine.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="garage"\nedition="2024"\n');
  await Bun.write(join(base,"src/lib.rs"),"pub mod machine; pub mod parts;");
  await Bun.write(file,driver);
  await Bun.write(join(base,"src/parts.rs"),structure);
  const index=moduleIndex(input,join(dir,"dest"),hostCfg("arm64","linux"));
  const r=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!();
  const cat=new ContextCatalog(r.scope,trait,[slot]);
  const vars=cat.locals("inspect",new Map([["gauge",item+"<$g>"]]),true);
  const target=r.scope.find(["Target"])!;
  const receiver=vars.get("self")!,gauge=vars.get("gauge")!;
  return (name="read",mutable=true)=>contextMethod(cat,target,name,r.scope,[{...receiver,mutable},gauge],true);
}
test("context methods infer lifetimes and associated slots through aliases at their source",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-context-catalog-"));
  try{
    const run=await example(dir);
    const method=run();
    expect(show(method.on)).toBe('Frame<$g, Self["Wheel"]>');
    expect(show(method.result)).toBe(show(method.on));
    expect(method.fn.body?.[0].kind).toBe("expr");
    expect(()=>run("private")).toThrow("visibility");
    expect(()=>run("read",false)).toThrow("loan");
    const rename=(s:string)=>s.replaceAll("Wheel","Sample").replaceAll("Driver","Inspector").replaceAll("Frame","Module")
      .replaceAll("Gauge","Feed").replaceAll("read","take").replaceAll("Reader","Action");
    const changed=await example(dir,rename(contract),rename(parts),"Inspector","Sample","Feed");
    expect(show(changed("take").on)).toBe('Module<$g, Self["Sample"]>');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("unrelated traits, missing receiver bounds and additional obligations are rejected",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-context-rejections-"));
  try{
    for(const [consumer,source] of [
      [contract.replace("type Wheel: Label","type Wheel"),parts],
      [contract,parts.replace("Reader<'a,'r,Wheel=W>","Reader<'r,'a,Wheel=W>")],
      [contract,parts.replace("Reader<'a,'r,Wheel=W>","Reader<'a,'r,Wheel=W> + Clone")],
      [contract,parts.replace("W:Label","W:Label + Clone")],
      [contract,parts.replace("Driver as Reader, ","")+" pub trait Reader<'x,'y>{ type Wheel; }"],
      [contract,parts.replace("Wheel=W","Bogus=W")],
      [contract,parts.replace("W:Label","W:Label,const N:usize")],
      [contract,parts.replace("pub fn read","pub unsafe fn read")]
    ]){
      const run=await example(dir,consumer,source);
      expect(()=>run()).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

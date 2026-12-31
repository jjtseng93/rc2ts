import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {standardFixture} from "./body-standard-fixture";

const definition=`macro_rules! chain {
    { $alt:ident, $(#[$a:meta])* pub fn $f:ident(&mut $s:ident,$($k:ident:$t:ty),* $(,)?)->&mut Self { $($body:tt)* } }=>{
        $(#[$a])* pub fn $f(&mut $s,$($k:$t),*)->&mut Self { $($body)* }
        #[doc = concat!("See ",stringify!($f),"().")]
        pub fn $alt(mut $s,$($k:$t),*)->Self { $s.$f($($k),*); $s }
    };
}`;
const consumer=`use crate::inputs::Sink;
pub fn label(s:&mut Sink,x:u32)->u32 { s.label(x); s.count }
pub fn owned(s:Sink)->Sink { s.with_label(7) }`;
const model=`pub struct Sink {pub count:u32}
impl Sink {
    chain! { with_label, #[inline] pub fn label(&mut self, x:u32,)->&mut Self {self.count=x;self} }
}`;
const shadow=definition.replace("$($k:$t),*)->&mut Self","$($k:bool),*)->&mut Self");
test("method signatures come from the invocation's actual expansion at its definition point",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-macro-methods-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {ts,target,main,out,cfg}=await standardFixture(dir,consumer,arch,{inputs:definition+model+shadow});
      expect(ts).toContain("s.label(x)");
      expect(ts).toContain("s.with_label(7)");
      const view=await Bun.file(join(out,"src/@subject.d.ts")).text();
      expect(view).toContain("label(x0:");
      expect(view).toContain("with_label(x0:");
      await Bun.write(main,`import {label,owned} from "./src/subject";
class Slot {
  count=0;
  label(x:number){this.count=x;return this;}
  with_label(x:number){this.label(x);return this;}
}
const s=new Slot();
console.log(label(s,19),owned(s)===s,s.count);`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,main],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      const module=auditProbe(dir,target,cfg),mixed=buildProbe(dir,main,cfg);
      expect(module.causes,module.log).toBe(0);
      expect(mixed.causes,mixed.log).toBe(0);
      for(const command of [[process.execPath,main],[mixed.probe]]){
        const r=Bun.spawnSync(command,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("19 true 7\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

test("missing, mismatched or duplicated member expansions cannot supply the method",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-macro-methods-invalid-"));
  try{
    for(const inputs of [
      model+definition,definition+shadow+model,
      definition.replace("pub fn $alt","pub fn different")+model,
      definition.replace("pub fn $alt","fn $alt")+model,
      definition.replace("pub fn $alt","#[remove] pub fn $alt")+model,
      definition+model.replace("x:u32","x:bool"),
      definition+model.replace("chain!","pub fn label(&mut self,x:u32){} chain!"),
      definition+model.replace("with_label,","42,"),
      definition+model.replace("chain!","#[remove] chain!")
    ])await expect(standardFixture(dir,consumer,"arm64",{inputs})).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

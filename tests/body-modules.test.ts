import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const library=`pub mod readings;
mod math;
pub use math::delta as difference;
pub fn compare(measured: i32, expected: i32) -> i32 {
    let item = readings::Value::new(measured);
    math::delta(item.current(), expected)
}
pub fn read(value: readings::Value) -> i32 { value.current() }`;
const readings=`pub struct Value { pub number: i32 }
impl Value {
    pub fn new(number:i32) -> Self { Self { number } }
    pub fn current(&self) -> i32 { self.number }
}`;
const math=`pub fn delta(x:i32, y:i32) -> i32 { x - y }`;
async function fixture(dir:string,arch:string,source=library){
  const base=join(dir,"sample"),out=join(dir,"out",arch);
  const path=(n:string)=>join(base,"src",n+".rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="test_exports"\nedition="2024"\n');
  await Bun.write(path("lib"),source);
  await Bun.write(path("readings"),readings);
  await Bun.write(path("math"),math);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"));
  const providers=new Map<string,string>();
  const emit=(name:string,rs:string)=>{
    const file=path(name);
    const resolver=idx.resolver(file,idx.target(file),f=>providers.get(f),true);
    return bodyModule(rustTokens(rs,true),resolver.recordIndex!(),resolver);
  };
  if(source.includes("mod readings;"))providers.set(path("readings"),emit("readings",readings));
  providers.set(path("math"),emit("math",math));
  return {idx,out,path,providers,run:(code=source)=>emit("lib",code)};
}
test("a body and its child modules share the same source paths and named public reexports",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-child-modules-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,providers,path,run}=await fixture(dir,arch);
      const ts=run();
      expect(ts).toContain("readings.Value.new(measured)");
      expect(ts).toContain("math.delta(item.current(), expected)");
      expect(ts).toContain("delta as difference");
      expect(ts).not.toContain("export { math");
      providers.set(path("lib"),ts);
      for(const [file,code] of providers)await Bun.write(idx.target(file),code);
      await idx.writePaths(providers);
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`import {compare,difference,read,readings} from "./lib";
console.log(compare(31,9),difference(5,8),read(readings.Value.new(42)));`);
      const audit=auditProbe(dir,idx.target(path("lib")),config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("22 -3 42\n");
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},60000);

test("the original declarations and executable child exports must match",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-module-errors-"));
  try{
    const {path,providers,run}=await fixture(dir,"arm64");
    expect(()=>run(library.replace("mod math;","pub mod math;"))).toThrow(SyntaxError);
    expect(()=>run(library.replace("math::delta as difference","math::missing as difference"))).toThrow(SyntaxError);
    const original=providers.get(path("readings"))!;
    providers.set(path("readings"),"export type Value = { number: number };");
    expect(()=>run()).toThrow(SyntaxError);
    providers.set(path("readings"),original);
    providers.delete(path("math"));
    expect(()=>run()).toThrow(SyntaxError);
    const quiet=await fixture(dir,"x64","mod math; pub fn choose(a:bool)->i32{if a{1}else{0}}");
    expect(quiet.run()).toContain('import "test_exports/math";');
    quiet.providers.delete(quiet.path("math"));
    expect(()=>quiet.run()).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
});

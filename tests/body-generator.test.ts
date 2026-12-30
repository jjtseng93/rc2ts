import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {translationIndex} from "../src/main";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {vecOps} from "../src/compat";
import {Iter} from "../src/std-iter";
import {auditProbe,buildProbe} from "./native-audit";

async function exercise(dir:string,out:string,dest:string,runner:string,expected:string){
  const entry=join(out,"run.ts"),config=join(out,"tsconfig.json");
  await Bun.write(entry,runner);
  const report=auditProbe(dir,dest,config);
  expect(report.causes,report.log).toBe(0);
  const {probe,causes,log}=buildProbe(dir,entry,config);
  expect(causes,log).toBe(0);
  for(const command of [[process.execPath,"--tsconfig-override="+config,entry],[probe]]){
    const r=Bun.spawnSync(command,{cwd:out});
    expect(r.exitCode,r.stderr.toString()).toBe(0);
    expect(r.stdout.toString()).toBe(expected);
  }
}
test("the complete unwinding generator preserves its inputs, wide seed and ordered effects",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-generator-"));
  const root=realpathSync(resolve(import.meta.dir,"../compiler"));
  const path="rustc_codegen_gcc/build_system/src/unwinding_difftest";
  const file=join(root,path,"generator.rs"),source=readFileSync(file,"utf8");
  const read=(part:string)=>readFileSync(join(root,path,"program",part+".rs"),"utf8");
  const expected=read("prelude")+"\nfn body() {\n    let v1 = D(2);\n    step(3);\n}\n\n"+read("main")+"\n";
  const runner=`
    import {Generator} from "./${path}/generator";
    const a=Generator.new(7n).program();
    if(a!==Generator.new(7n).program()||a===Generator.new(8n).program())throw Error("seed");
    if(!a.includes("    let v1: Box<dyn Named> = Box::new(D(2));")||
       !a.includes("    for i6 in 0..2u32 {"))throw Error("choice or formatting");
    for(let i=0n;i<16n;i++){
      if(Generator.new(i).program().length===0)throw Error("iteration");
    }
    for(const i of [9007199254740992n,9223372036854775807n,9223372036854775808n,18446744073709551615n]){
      if(Generator.new(i).program().length===0)throw Error("wide seed");
    }
    console.log(Generator.new(0xffff_ffff_ffff_ffffn).program());
  `;
  try{
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch,"linux");
      const idx=translationIndex(root,out,cfg,sourceOptions(["--compiler-targets"])),dest=idx.target(file);
      const resolver=idx.resolver(file,dest,()=>undefined,true);
      const ts=translate(source,dest,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("class Generator");
      expect(ts).toContain("u64.wrapping_add(");
      expect(ts).toContain("u64.wrapping_mul(");
      expect(ts).toContain("program/prelude.rs.data");
      expect(ts).toContain("program/main.rs.data");
      await Bun.write(dest,ts);
      await idx.writePaths(new Map([[file,ts]]));
      await exercise(dir,out,dest,runner,expected);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

const sample=String.raw`
pub const TEXT: &str = include_str!("greeting.txt",);
pub struct Seq(u64);
impl Seq {
    fn take(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(1);
        self.0
    }
    pub fn render(&mut self, count: u32) -> String {
        let 鍵 = TEXT;
        (0..count).map(|_| format!("{{{鍵}}}🚀{}·{}", self.take(), self.take())).collect::<Vec<_>>().join("\r\n")
    }
}
pub fn first<T: Copy>(s: &[T]) -> T { s[0] }
pub fn select(values: &Vec<u32>) -> u32 { first(values) }
pub fn ordered(s: &mut Seq) -> String {
    let mut out = vec!["🧪".to_string(), "me".to_string(), "end".to_string()];
    let removed = out.remove(1);
    for _ in 0..s.take() as u32 { out.push(removed.clone()); }
    out.into_iter().map(|line| format!("{{{line}}}")).collect::<Vec<_>>().join("/")
}`;
async function fixture(dir:string,source:string,data:string|Uint8Array){
  const base=join(dir,"sample"),out=join(dir,"generated"),file=join(base,"src/lib.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(join(base,"src/greeting.txt"),data);
  await Bun.write(file,source);
  const idx=moduleIndex(base,out,hostCfg("arm64","linux")),dest=idx.target(file);
  const resolver=idx.resolver(file,dest,()=>undefined,true);
  const code=bodyModule(rustTokens(source,true),resolver.recordIndex!(),resolver);
  await Bun.write(dest,code);
  await idx.writePaths(new Map([[file,code]]));
  return {dest,out,code};
}
test("UTF-8 includes and captured strings retain BOM, CRLF, scalar boundaries and evaluation order",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-generator-text-"));
  try{
    const text="\ufeff漢字 e\u0301 👨‍👩‍👧‍👦\r\n\0";
    const {dest,out}=await fixture(dir,sample,text);
    const runner=`
      import {Seq,TEXT,ordered,select} from "./src/lib";
      const s=new Seq(0xffff_ffff_ffff_fffen);
      if(s.render(0)!==""||select([8,7])!==8)throw Error("empty range or selection");
      console.log(JSON.stringify(TEXT));
      console.log(JSON.stringify(s.render(2)));
      const v=new Seq(1n);
      console.log(ordered(v),String(v._0));
    `;
    const rendered="{"+text+"}🚀18446744073709551615·0\r\n{"+text+"}🚀1·2";
    await exercise(dir,out,dest,runner,JSON.stringify(text)+"\n"+JSON.stringify(rendered)+"\n{🧪}/{end}/{me}/{me} 2\n");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("reject invalid literals, missing Copy, unbounded narrowing and escaping includes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-generator-errors-"));
  try{
    await Bun.write(join(dir,"outside.txt"),"outside");
    for(const [a,b] of [
      ["greeting.txt","../../outside.txt"],["include_str!","hidden::include_str!"],
      ["TEXT: &str","TEXT: u8"],["{鍵}","{absent}"],["{鍵}","{鍵:>8}"],
      ["{鍵}","{鍵"],["Copy","Clone"],["&Vec<u32>) -> u32","&Vec<String>) -> String"],
      ["self.0.wrapping_add(1)","self.0.wrapping_add(1u32)"],
      ["self.0.wrapping_add(1)","self.0 >> 64"],
    ])await expect(fixture(dir,sample.replace(a,b),"ok")).rejects.toThrow();
    await expect(fixture(dir,sample+" fn bad(x:u64)->usize{x as usize}","ok")).rejects.toThrow();
    await expect(fixture(dir,sample,new Uint8Array([0xc3,0x28]))).rejects.toThrow(/UTF-8/);
    const data=[1,2];
    expect(()=>vecOps.remove(data,2)).toThrow(RangeError);
    expect(data).toEqual([1,2]);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("mapping ranges stays lazy through partial iteration and repeated collection",()=>{
  const calls:number[]=[];
  const mapped=Iter.range(3,6).map(i=>{calls.push(i);return i+1;});
  expect(calls).toEqual([]);
  expect(mapped.next()).toBe(4);
  expect(calls).toEqual([3]);
  expect(mapped.collect()).toEqual([5,6]);
  expect(calls).toEqual([3,4,5]);
  expect(mapped.collect()).toEqual([]);
  expect(Iter.range(10,1).collect()).toEqual([]);
});

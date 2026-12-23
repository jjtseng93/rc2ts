import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {inputModule} from "../src/input-module";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const source=`use orchard::{DefaultFlag, Standard, Entry};
use super::Selector;

impl Selector {
    pub fn check<'a>(&'a self, mut previous: bool, item: &Entry, fallback: &DefaultFlag) -> bool {
        // 每個參數只求值一次 🦀
        previous = item.select(previous, self.enabled);
        if self.enabled {
            item.select(previous, fallback.active())
        } else {
            previous
        }
    }

    pub fn configured(&self, mut value: bool, opt: &Standard, item: &Entry<bool>) -> bool {
        let mut result = value;
        result = opt.apply(result);
        value = item.select(result, self.enabled);
        value
    }
}`;
test("input declarations resolve defaults at the definition, keep borrow lifetimes and allow scalar rebindings",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-bindings-")),src=join(dir,"src"),out=join(dir,"output");
  const file=join(src,"app/src/check.rs");
  try{
    const write=(file:string,s:string)=>Bun.write(join(src,file),s);
    const pkg=(name:string)=>'[package]\nname="'+name+'"\nversion="0.1.0"\nedition="2024"\n';
    await write("orchard/Cargo.toml",pkg("orchard"));
    await write("orchard/src/lib.rs",`pub struct DefaultFlag {pub inner:bool}
impl DefaultFlag { pub fn active(&self)->bool {self.inner} }
pub struct Standard<T=DefaultFlag> {value:T}
impl<T> Standard<T> {pub fn apply(&self, value:bool)->bool { !value }}
pub struct Entry<T=bool> {pub value:T}
impl<T> Entry<T> {pub fn select(&self,a:T,b:T)->T {a}}`);
    await write("app/Cargo.toml",pkg("app")+'[dependencies]\norchard={path="../orchard"}\n');
    await write("app/src/lib.rs","mod check; pub struct Selector { pub enabled: bool }");
    await Bun.write(file,source);
    const idx=moduleIndex(src,out),target=idx.target(file);
    const run=(rs:string)=>inputModule(rustTokens(rs,true),idx.resolver(file,target,()=>undefined,true).recordIndex!);
    const code=run(source)!;
    expect(code).toBeDefined();
    expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
    expect(code).toContain("每個參數只求值一次 🦀");
    expect(code).toContain("result = opt.apply(result);");
    await Bun.write(target,code);
    await idx.writePaths(new Map([[file,code]]));
    const settings=join(out,"tsconfig.json");
    const paths=(await Bun.file(settings).json()).compilerOptions.paths;
    const contract=async(name:string)=>Bun.file(join(out,paths["type:orchard::"+name+"::@input"][0])).text();
    expect(await contract("Entry")).toContain("Entry<T = boolean>");
    expect(await contract("Standard")).toContain('Standard<T = import("type:orchard::DefaultFlag::@input").DefaultFlag>');
    for(const [a,b] of [["mut previous","previous"],["let mut result","let result"],["&'a self","&'b self"],
      ["previous = item.select(previous, self.enabled);","previous = item;"],["&Entry<bool>","&Entry<DefaultFlag>"]]){
      expect(run(source.replace(a,b))).toBeUndefined();
    }
    const entry=join(out,"caller.ts");
    await Bun.write(entry,`import {impl} from "./app/src/check";
const events:string[]=[];
const select={select(a:boolean,b:boolean){events.push("s");return a!==b;}};
const fallback={active(){events.push("f");return false;}};
const opt={apply(v:boolean){events.push("a");return !v;}};
const unit=impl({enabled:true});
console.log(unit.check(false,select,fallback),unit.configured(true,opt,select),events.join(""));`);
    const {probe,log,causes}=buildProbe(dir,entry,settings);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("true true sfsas\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

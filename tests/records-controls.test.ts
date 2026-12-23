import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {inputModule} from "../src/input-module";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const extension=`use orchard as store;
use orchard::fruit as data;
use super::Bin;

impl Bin {
    pub fn choose(&self, check:&store::Selector, active: &data::Entry<bool>, saved:Option<bool>) -> bool {
        debug_assert!(!check.invert());
        let primary = if check.active {
            self.first
        } else {
            self.second
        };
        if let Some(previous) = saved {
            active.pick(previous, primary)
        } else {
            active.pick(primary, self.first)
        }
    }
    pub fn choose_alternate(&self, first_selector: &store::Selector, next_selector: &store::Selector, replacement: &data::Entry<bool>) -> bool {
        if first_selector.invert() || next_selector.invert() && first_selector.active {
            replacement.pick(next_selector.active, self.second)
        } else {
            replacement.pick(next_selector.invert(), self.first)
        }
    }
}`;

test("external modules, renamed crate roots, optional booleans and lazy branches share the input resolver",async()=>{
  const base=mkdtempSync(join(tmpdir(),"rc2ts-controls-")),src=join(base,"src"),dest=join(base,"out");
  try{
    const write=(path:string,text:string)=>Bun.write(join(src,path),text);
    const pkg=(name:string)=>`[package]\nname="${name}"\nversion="0.1.0"\nedition="2021"\n`;
    await write("orchard/Cargo.toml",pkg("orchard"));
    await write("test_app/Cargo.toml",pkg("test_app")+'[dependencies]\norchard={path="../orchard"}');
    await write("orchard/src/lib.rs",`pub mod fruit;
pub struct Selector { pub active: bool }
impl Selector {
    pub fn invert(&self) -> bool { !self.active }
}`);
    await write("orchard/src/fruit.rs",`pub struct Entry<T> { pub choice: T }
impl<T> Entry<T> {
    pub fn pick(&self, one: T, other:T) -> T { one }
}`);
    await write("test_app/src/lib.rs","pub mod apply; pub struct Bin{pub first:bool,pub second:bool}");
    const file=join(src,"test_app/src/apply.rs");
    await Bun.write(file,extension);
    const idx=moduleIndex(src,dest),target=idx.target(file),resolver=idx.resolver(file,target,()=>undefined,true);
    const ts=translate(extension,target,resolver);
    expect(similarity(extension,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain('import { self as store } from "orchard";');
    expect(ts).toContain('import { fruit as data } from "orchard";');
    expect(ts).toContain("if (previous !== null)");
    expect(ts).toContain("if (first_selector.invert() || next_selector.invert() && first_selector.active)");
    const run=(rs:string,debug=true)=>inputModule(rustTokens(rs,true),resolver.recordIndex!,debug);
    expect(run(extension,false)).toBeUndefined();
    for(const [from,to] of [
      ["orchard::fruit","orchard::wrong"],["&data::Entry<bool>","&data::Other<bool>"],
      ["saved:Option<bool>","saved:Option<Option<bool>>"],["saved:Option<bool>","saved:bool"],
      ["if check.active","if check"],["|| next_selector.invert()","|| next_selector"],
      ["debug_assert!(!check.invert())","debug_assert!(!check)"],
      ["active.pick(previous, primary)","active.pick(previous, check)"],
      ["self.second\n        };","check\n        };"],
    ])expect(run(extension.replace(from,to)),from).toBeUndefined();
    await Bun.write(target,ts);
    await idx.writePaths(new Map([[file,ts]]));
    const entry=join(dest,"demo.ts");
    await Bun.write(entry,`import {impl} from "./test_app/src/apply";
class Selector{
    reads=0;
    constructor(public active:boolean){}
    invert(){this.reads++;return !this.active;}
}
class Entry{
    pick(first:boolean,second:boolean){return first;}
}
const choice=impl({first:true,second:false});
const input=new Selector(true),other=new Selector(false),entry=new Entry();
console.log(choice.choose(input,entry,null),choice.choose(input,entry,false),choice.choose(input,entry,true));
console.log(choice.choose_alternate(input,other,entry),choice.choose_alternate(other,input,entry));
console.log(input.reads,other.reads);
let threw=false;
try{choice.choose(other,entry,null);}catch{threw=true;}
console.log(threw);`);
    const {probe,causes,log}=buildProbe(base,entry,join(dest,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("true false true\nfalse true\n4 2\ntrue\n");
    }
  }finally{rmSync(base,{recursive:true,force:true});}
},60_000);

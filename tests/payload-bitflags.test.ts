import {test,expect} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {flagSource,rules} from "./payload-flag-rules";

const decl=`pub use local::Color;
mod local {
    pub struct Color(u8);
    masks::bitflags! { impl Color:u8 {
        const Green = 0b111;
        const Orange = 0b1000_0111;
        const Blue = 1 << 4;
    } }
}
mod site;`;

function binding(src=decl,macros=rules){
  const root=mkdtempSync(join(tmpdir(),"rc2ts-flags-check-"));
  try{
    const dir=join(root,"input"),pkg=flagSource(join(root,"pkg"),macros);
    mkdirSync(join(dir,"crate/src"),{recursive:true});
    writeFileSync(join(dir,"crate/Cargo.toml"),'[package]\nname="demo"\nversion="0.1.0"\nedition="2021"\n[dependencies]\nmasks={package="bitflags",version="2"}');
    writeFileSync(join(dir,"crate/src/lib.rs"),src);
    const file=join(dir,"crate/src/site.rs");
    writeFileSync(file,"use crate::Color as Palette;");
    const m=moduleIndex(dir,join(root,"output"),hostCfg(),undefined,undefined,[pkg]);
    return m.resolver(file,m.target(file),()=>undefined,true).recordIndex!().scope.find(["Palette"]);
  }finally{rmSync(root,{recursive:true,force:true});}
}

test("inline flags retain binary masks through the original package, module and import aliases",()=>{
  const item=binding();
  expect(item?.owner.id).toBe("demo::local");
  expect([...item!.flags!.values]).toEqual([["Green","0b111"],["Orange","0b1000_0111"],["Blue","1 << 4"]]);
  expect(item!.flags!.orAssign).toBeTrue();
  expect(item!.flags!.ts).toContain("export const Blue = 1 << 4;");
});

test("inline flags require an unshadowed verified definition, the actual width and valid masks",()=>{
  for(const [before,after] of [
    ["Color(u8)","Color(u16)"],["0b111","0b100000000"],["0b111","0b012"],["0b111","0b11 | 1"],
    ["Orange","Green"],["1 << 4","1 << 8"],["masks::bitflags!", "mod masks {} masks::bitflags!"],
    ["masks::bitflags!", "use crate::other as masks; masks::bitflags!"],
  ]){
    const source=(after.includes("crate::other")?"mod other {}\n":"")+decl.replace(before,after);
    const item=binding(source);
    expect(item?.owner.id,after).toBe("demo::local");
    expect(item?.flags,after).toBeUndefined();
  }
  for(const [before,after] of [
    ["Self(bits)","Self(0)"],["self.0 | other.0","self.0 & other.0"],
    ["::from_bits_retain($value)","::from_bits_retain(0)"],
  ])expect(binding(decl,rules.replace(before,after))?.flags,after).toBeUndefined();
});

test("the BitOrAssign and insert bodies must independently establish a write",()=>{
  for(const [before,after] of [
    ["self.insert(other);","self.insert(*self);"],
    ["*self=Self(self.0).union(other);","*self=other;"],
    ["BitOrAssign","NotBitOrAssign"],
  ]){
    const flags=binding(decl,rules.replace(before,after))?.flags;
    expect(flags?.members.has("Orange")).toBeTrue();
    expect(flags?.orAssign).toBeFalse();
  }
});

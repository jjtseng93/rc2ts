import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {MutU32} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {rustTokens} from "../src/rust";
import {receiverModule} from "../src/receiver-module";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const root=resolve("compiler"),file=join(root,"rustc_target/src/callconv/hexagon.rs");
const original=readFileSync(file,"utf8");

test("mutably borrowed integers retain writes with checked and wrapping arithmetic",()=>{
  const zero=new MutU32(0);
  expect(zero.is_multiple_of(0)).toBe(true);
  expect(()=>zero.v-=1).toThrow();
  expect(zero.v).toBe(0);
  const max=new MutU32(0xffff_ffff);
  expect(()=>max.v+=1).toThrow();
  expect(max.v).toBe(0xffff_ffff);
  expect(max.is_multiple_of(0)).toBe(false);
  expect(max.is_multiple_of(2)).toBe(false);
  expect(max.is_multiple_of(3)).toBe(true);
  const wrapped=new MutU32(0,false);
  wrapped.v-=1;
  expect(wrapped.v).toBe(0xffff_ffff);
  wrapped.v+=1;
  expect(wrapped.v).toBe(0);
  expect(()=>new MutU32(-1,false)).toThrow();
});

test("borrow field identity, width, conditionals and helper effects are verified before translation",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-receiver-state-"));
  try{
    const index=moduleIndex(root,dir);
    const run=(rs:string,checked=true)=>{
      const resolver=index.resolver(file,index.target(file),()=>undefined,true);
      return receiverModule(rustTokens(rs,true),resolver.recordIndex!,checked)!;
    };
    const renamed=original.replaceAll("HexagonCallConv","Example").replaceAll("regs_left","remaining")
      .replaceAll("ARG_REGS","SLOTS").replace("SLOTS: u32 = 6","SLOTS: u32 = 4").replace("/// The number","/// 測試 🦀 The number");
    const code=run(renamed);
    expect(similarity(renamed,code)).toBeGreaterThanOrEqual(.6);
    expect(code).toContain("/// 測試 🦀");
    expect(code).toContain("class Example");
    expect(code).toContain("new MutU32(SLOTS)");
    expect(code).toContain("remaining.v -= 2;");
    expect(code).toContain("this.remaining");
    expect(code).toContain("const SLOTS: number = 4;");
    expect(run(renamed,false)).toContain("new MutU32(SLOTS, false)");
    for(const [from,to] of [
      ["regs_left: u32,","regs_left: u64,"],["ARG_REGS: u32 = 6","ARG_REGS: u32 = 4294967296"],
      ["regs_left: ARG_REGS","regs_left: true"],["regs_left: ARG_REGS","regs_left: ARG_REGS, regs_left: 3"],
      ["&mut self.regs_left","&mut self.missing"],["&mut self.regs_left","self.regs_left"],
      ["*regs_left -= 1","*regs_left -= true"],["is_multiple_of(2)","is_multiple_of(false)"],
      ["regs_left: &mut u32","regs_left: &u32"],["let in_regs =","let ARG_REGS ="],
      ["return false;","return 2;"],["if in_regs","if 1"],["if in_regs","if self"]
    ]){
      const changed=original.replace(from,to);
      expect(changed).not.toBe(original);
      expect(()=>run(changed),from+" -> "+to).toThrow();
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},30000);

test("register consumption across a sequence of calls agrees in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-registers-"));
  try{
    const entry=join(import.meta.dir,"records-state-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const expected=[
      "ret 1 r1","ret 2 r2","ret 3 r4","ret 4 r4","ret 5 r8","ret 8 r8","ret 9 p","ret 18446744073709551615 p",
      // One 32-bit slot, then a pair with an alignment hole. Two slots remain.
      "pair 3 r4","pair 5 r8","pair 3 r4","pair 3 r4","pair 3 as","pair 3 as","stack ar4",
      // Only the indirect pointer consumes a slot in the first four calls.
      "unsized -","scalar w32","aggregate s","indirect p",
      ...Array(4).fill("scalar w32"),"last as as",
      ...Array(6).fill("new r4"),"new as",""
    ].join("\n");
    for(const args of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(args);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(expected);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},30000);

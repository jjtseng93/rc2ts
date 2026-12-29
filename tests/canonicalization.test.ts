import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {ordTriple,ordPair} from "../src/collections";

test("resolved operator groups, projection ranks and local names follow Rust tokens",()=>
  verifyPass("canonicalization",(source,gen)=>{
    const ts=gen(source.replaceAll("canonicalize_binary_operations","運算排序")
      .replaceAll("projection_rank","次序").replace("Deref => 0","Deref => 21")
      .replace("true, BinOp::Gt","true, BinOp::Ge"));
    expect(ts).toContain("function 運算排序");
    expect(ts).toContain("次序(");
    expect(ts).toContain("ProjectionElem.Deref,21,");
    expect(ts).toContain("[BinOp.Lt],[true,BinOp.Ge]");
    for(const [from,to] of [
      ["lhs.cmp(rhs)","rhs.cmp(lhs)"],["Field(..)","Field(_)"],["Deref => 0","Index(_) => 0"],
      ["BinOp::Eq |",""],["BinOp::BitAnd","BinOp::BitOr"],["true, BinOp::Gt","true, BinOp::Fake"],
      ["lhs.ty(","rhs.ty("],["std::mem::swap","my::swap"],["l0, l1, l2","l1, l0, l2"],
      ["Ordering::Less => Some(false)","Ordering::Less => Some(true)"],
    ]){
      const changed=source.replace(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  },"../rust/library"),180_000);

test("tuple ordering is lexicographic up to u64::MAX and compares optional interned IDs by index",()=>{
  const max=(1n<<64n)-1n;
  expect(ordTriple(max,0n,false)>ordTriple(max-1n,max,true)).toBe(true);
  expect(ordTriple(max,max,true)-ordTriple(max,max,false)).toBe(1n);
  const first={as_u32(){return 0;}},last={as_u32(){return 0xffff_ff00;}};
  expect(ordPair([null,0xffff_ff00])<ordPair([first,0])).toBe(true);
  expect(ordPair([last,0])>ordPair([first,0xffff_ff00])).toBe(true);
});

for(const mixed of [false,true])test("typed mutable operands and all projections "+(mixed?"alongside body visitors":"by themselves"),()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-canonical-"));
  try{
    const file=resolve(import.meta.dir,mixed?"canonicalization-mixed-aot.ts":"canonicalization-aot.ts");
    const {probe,causes}=buildProbe(dir,file);
    expect(causes).toBe(0);
    for(const cmd of [[process.execPath,file],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe(mixed?"canonical\ninstance\n3 blocks, 2 copies, 1 temporary, CFG preserved":"canonical");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

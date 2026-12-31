import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {standardFixture} from "./body-standard-fixture";
import {Range} from "../src/std-iter";

const ops="pub struct Range<I>{pub start:I,pub end:I,}";
const source=`use std::ops::Range as Window;
pub struct Position{pub line:usize}
pub fn at(line:usize)->Position{Position{line}}
pub fn limits(lo:Position,hi:Position)->Window<Position>{lo..hi}
pub fn last_line(r:&Window<Position>)->usize{r.end.line}
pub fn window(first:usize,last:usize)->Window<usize>{first..last}
pub fn fixed()->Window<u8>{1..4}
pub fn advance(input:&mut Window<usize>)->usize {
    input.next().unwrap_or(90)
}
pub fn trim(input:&mut Window<usize>)->usize {
    input.next_back().unwrap_or(91)
}
pub fn rewind(input:&mut Window<usize>,start:usize){
    input.start=start;
}
pub fn bounds(input:&Window<usize>)->(usize,usize,usize){
    (input.start,input.end,input.len())
}
pub fn hits(input:&Window<usize>,index:usize)->bool{
    !input.is_empty() && input.contains(&index)
}
pub fn reverse(input:&Window<usize>)->Vec<usize>{
    input.clone().rev().collect()
}
pub fn total(input:Window<i32>)->i32{
    let mut sum = 0;
    for n in input {sum += n;}
    sum
}
pub fn signed(first:i32,last:i32)->i32{total(first..last)}
`;
test("ops::Range retains both fields and shares its exact-size double-ended cursor",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-range-"));
  try{
    for(const arch of ["arm64","x64"]){
      const rs=arch==="arm64"?source:source.replace("std::ops::Range as Window","core::ops::Range").replaceAll("Window","Range");
      const {ts,out,main,target,cfg}=await standardFixture(dir,rs,arch,{modules:{ops}});
      expect(ts).toContain(arch==="arm64"?"Range as Window":"import { Range }");
      expect(ts).toContain("input.clone().rev()");
      await Bun.write(main,`import {window,fixed,advance,trim,rewind,bounds,hits,reverse,signed,limits,last_line,at} from "./src/subject";
const lo=at(2),hi=at(12),lines=limits(lo,hi);
if(lines.start!==lo||lines.end!==hi||last_line(lines)!==12)throw Error("record endpoints");
const r=window(2,6),small=fixed(),empty=window(7,3);
console.log(small.start,small.end,hits(r,2),hits(r,6),signed(-3,3));
console.log(advance(r),trim(r),reverse(r).join(","),bounds(r).join(","));
console.log(advance(r),trim(r),advance(r),trim(r),bounds(r).join(","));
console.log(advance(empty),trim(empty),bounds(empty).join(","));
rewind(empty,1);
console.log(trim(empty),advance(empty),trim(empty),hits(empty,1));`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,main],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      const mod=auditProbe(dir,target,cfg);
      expect(mod.causes,mod.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("1 4 true false -3\n2 5 4,3 3,5,2\n3 4 90 91 4,4,0\n90 91 7,3,0\n2 1 91 false\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("wrong Range definitions, invalid operands and shared mutation are refused",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ops-"));
  try{
    const rs="use std::ops::Range;pub fn sample(n:u8)->Range<u8>{1..n}";
    for(const wrong of [ops.replace("start","from"),ops.replace("end:I","end:usize"),ops.replace("pub end","end"),ops.replace("I>{","I,J>{")])
      await expect(standardFixture(dir,rs,"arm64",{modules:{ops:wrong}})).rejects.toThrow(SyntaxError);
    for(const wrong of [
      rs.replace("1..n","1..=n"),rs.replace("1..n","1u16..n"),rs.replaceAll("u8","u64"),
      source.replace("input.contains(&index)","input.contains(index)"),
      source.replace("input:&mut","input:&"),source.replace("Window<usize>","Window<f32>"),
      source.replace("r.end.line","r.len()"),
      source.replace("r.end.line","r.next().unwrap().line"),
    ])await expect(standardFixture(dir,wrong,"arm64",{modules:{ops}})).rejects.toThrow(SyntaxError);
    await expect(standardFixture(dir,rs.replace("std::ops","std::range"),"arm64",{modules:{range:ops}})).rejects.toThrow(SyntaxError);
    expect(()=>new Range(0.5,2)).toThrow(RangeError);
    expect(()=>new Range(-Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER).len()).toThrow(RangeError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {flagSource} from "./payload-flag-rules";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {indices,slice} from "../src/niche-range";
const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_target/src/callconv/x86_64";
const read=(f:string)=>readFileSync(f,"utf8");

test("class order, lane shifts, register accounting and source operands",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-lanes-"));
  try{
    const flags=flagSource(join(work,"flags"));
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),undefined,undefined,[flags]);
      const file=join(compiler,id+".rs"),to=db.target(file),source=read(file);
      const render=(s:string)=>translate(s,to,db.resolver(file,to,()=>undefined,true));
      const ts=render(source);
      expect(read(join(output,id+".ts"))).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(arch==="x64")continue;
      const altered=source.replaceAll("classify_arg","分派").replaceAll("X86_64CallConv","呼叫規約")
        .replaceAll("needed_int","需求").replace("usize = 6;","usize = 12;");
      const other=render(altered);
      expect(other).toContain("class 呼叫規約");
      expect(other).toContain("MAX_INT_REGS:usize=12");
      expect(other).toContain("cls_or_mem=分派(cx,arg)");
      expect(other).toContain("需求+=1");
      for(const [before,after] of [
        ["Int,\n    Sse,", "Sse,\n    Int,"],
        ["usize = 512;","usize = 513;"],
        ["saturating_sub(1)","saturating_sub(2)"],
        ["if is_arg && let Ok","if !is_arg && let Ok"],
        ["arg.layout.backend_repr.is_bool()","false"],
        ["variants.indices()","variants.indices().rev()"],
        ["Class::Int => Class::Int","Class::Int => Class::X87"],
      ]){
        expect(source).toContain(before);
        expect(()=>render(source.replace(before,after))).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},240_000);

test("fixed windows are bounded, stop at the first mismatch, and validate the index sentinel",()=>{
  const data=Uint8Array.of(1,2,3,4,5);
  const seen:number[]=[];
  expect(slice(data,1,4).iter().take_while(c=>{seen.push(c);return c<3;}).count()).toBe(1);
  expect(seen).toEqual([2,3]);
  expect(slice(data,2).array_windows()).toEqual([[3,4],[4,5]]);
  expect(()=>slice(data,1,0)).toThrow();
  expect(()=>slice(data,5,6)).toThrow();
  expect(indices([1,2],2)).toEqual([0,1]);
  expect(()=>indices([1,2],1)).toThrow();
});

test("recursive unions, X87, SIMD, bool, Darwin, memory and exhausted register paths",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-eights-"));
  try{
    expect(auditProbe(work,join(output,id+".ts")).causes).toBe(0);
    const caller=join(import.meta.dir,"eightbyte-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    // The non-scalar SIMD receiver carries a poison Bool. It must never
    // reach Scalar.is_bool or request an 8-bit integer extension.
    expect(jit.stdout.toString().trim().split("\n")).toEqual([
      "bool?","pass 32n","bool?","pass 32n","bool?","extend 8n","pass 32n","bool?","reg Float 10n",
      ...Array(4).fill("undefined Integer 8n"),...Array(2).fill("undefined Float 8n"),
      ...Array(2).fill("undefined Integer 8n"),...Array(2).fill("undefined Float 4n"),
      ...Array(2).fill("undefined Integer 4n"),"pass 32n","remaining 0 4","indirect","stack",
      "Float Integer 8n","undefined vector 32n","stack","stack",...Array(5).fill("pass 32n"),
      "stack","remaining 0 6","extend 32n",
    ]);
  }finally{rmSync(work,{recursive:true,force:true});}
},240_000);

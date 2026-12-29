import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {Size} from "../output/rustc_abi/src/lib.scalars";
import {AllocRange,alloc_range} from "../output/rustc_middle/src/mir/interpret/allocation.ranges";
import {InitMask,range_as_init_chunks} from "../output/rustc_middle/src/mir/interpret/allocation/init_mask.mask";
const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_middle/src/mir/interpret/allocation",file=join(compiler,id,"init_mask/tests.rs");
const target=join(output,id,"init_mask/tests.ts"),read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("mask assertions resolve an actual AllocRange, Size and the selected storage methods",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-masks-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
      const dest=db.target(file);
      const resolver=()=>db.resolver(file,dest,()=>undefined,true);
      const render=(s:string)=>translate(s,dest,resolver());
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(target)).toEndWith(ts);
      if(arch==="x64")continue;
      const changed=render(source.replaceAll(/\bmask\b/g,"遮罩").replaceAll("should be set","應已初始化🌲"));
      expect(changed).toContain("遮罩.set_range(");
      expect(changed).toContain("應已初始化🌲");
      for(const [a,b] of [["500","9007199254740993"],["let mut mask","let mask"],["blocks.blocks.len()","blocks.blocks.capacity()"],
        ["alloc_range;","AllocRange;"],["1, mask.range_as_init_chunks","1, mask.unknown"],["mask.get(","mask.set("],["{i}","{other}"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b)),a).toThrow();
      }
      const scope=resolver().recordIndex!().scope.parent!()!;
      for(const [owner,token,replacement] of [[scope,"trailing_zeros","leading_zeros"],[scope,"64","32"],[scope.parent!()!,"subrange","slice"]] as const){
        const row=owner.source().tokens;
        const pos=row.indexOf(token);
        expect(pos).toBeGreaterThan(0);
        row[pos]=replacement;
        try{expect(()=>render(source),token).toThrow();}finally{row[pos]=token;}
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("lazy, materialized and partially overwritten masks obey byte and block boundaries",()=>{
  const range=(start:number,end:number)=>AllocRange.from_usize({start,end});
  const mask=InitMask.new(Size.from_bytes(257),false);
  const data=new Uint8Array(257);
  const whole=range(0,257);
  for(const [start,end,state] of [[1,257,1],[63,193,0],[64,128,1],[126,190,1],[127,129,0],[129,192,0],[2,256,0],[0,257,1]]){
    mask.set_range(range(start,end),state===1);
    data.fill(state,start,end);
    let n=0;
    for(let i=0;i<data.length;i++){
      expect(mask.get(Size.from_bytes(i))).toBe(data[i]===1);
      if(i===0||data[i]!==data[i-1])n++;
    }
    expect(range_as_init_chunks(mask,whole).count()).toBe(n);
    const first=data.indexOf(0);
    const result=mask.is_range_initialized(whole);
    expect(result.ok).toBe(first===-1);
    if(!result.ok){
      const next=data.indexOf(1,first);
      expect(result.error.start.bytes()).toBe(BigInt(first));
      expect(AllocRange.end(result.error).bytes()).toBe(BigInt(next<0?data.length:next));
    }
  }
  expect(mask.blocks.blocks).toBeNull();
  const missing=mask.is_range_initialized(range(127,259));
  expect(missing.ok).toBe(false);
  if(!missing.ok)expect(missing.error.size.bytes()).toBe(2n);
  expect(range_as_init_chunks(mask,range(19,19)).count()).toBe(0);
  expect(()=>range_as_init_chunks(mask,range(0,258))).toThrow();
  expect(()=>AllocRange.subrange(whole,range(0,258))).toThrow();
  expect(()=>AllocRange.end(alloc_range(Size.from_bytes(0xffff_ffff_ffff_ffffn),Size.from_bytes(1)))).toThrow();
  expect(()=>range(2,1)).toThrow();
});

test("the upstream cases and additional cross-block reader agree on JIT and native",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-mask-probe-"));
  try{
    for(const path of [target,join(output,id,"init_mask.mask.ts"),join(output,id+".ranges.ts")])
      expect(auditProbe(work,path).causes).toBe(0);
    const caller=join(import.meta.dir,"mask-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(run.stdout.toString().trim()).toBe("ok\nfalse 0 63\ntrue 63 65\nfalse 65 129\ntrue 129 193\nfalse 193 256\n65 64");
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

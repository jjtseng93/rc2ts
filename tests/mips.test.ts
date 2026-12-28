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
import {ArgAttribute,ArgAttributes,CastTarget,Reg} from "../output/rustc_target/src/callconv";
import {ArrayVec} from "../src/compat";
import {Align,Size} from "../output/rustc_abi/src/lib.receivers";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_target/src/callconv",entries=["mips64"];
const read=(f:string)=>readFileSync(f,"utf8");

test("prefix and slot bounds are sourced from the upstream receiver",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-slots-"));
  try{
    const flags=flagSource(join(work,"flags"));
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),undefined,undefined,[flags]);
      for(const key of entries){
        const file=join(compiler,id,key+".rs"),to=db.target(file),source=read(file);
        const render=(s:string)=>translate(s,to,db.resolver(file,to,()=>undefined,true));
        const ts=render(source);
        expect(read(join(output,id,key+".ts"))).toEndWith(ts);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        if(arch==="x64")continue;
        const altered=source.replaceAll("float_reg","浮點暫存器").replaceAll("NUM_ARG_SLOTS","數目").replace("數目: u64 = 8","數目: u64 = 12");
        expect(render(altered)).toContain("數目:u64=12n");
        expect(render(altered)).toContain("const reg=浮點暫存器(arg0)");
        for(const [a,b] of [["offset - last_offset","last_offset - offset"],["prefix.try_push(Reg::i64())","prefix.push(Reg::i32())"],
          ["NUM_ARG_SLOTS: u64 = 8","NUM_ARG_SLOTS: u64 = 18446744073709551616"],
          ["with_assumption: true","with_assumption: false"],["InReg.into()","Writable.into()"],
          ["size - Size::from_bytes","size + Size::from_bytes"],["Float::F16 => None","Float::F64 => None"]]){
          expect(source).toContain(a);
          expect(()=>render(source.replace(a,b)),a).toThrow();
        }
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("checked sizes, ordered alignments and moved prefix attributes",()=>{
  const lo=Size.from_bytes(2n),hi=Size.from_bytes(12n);
  expect(hi.sub(lo).bytes()).toBe(10n);
  expect(()=>lo.sub(hi)).toThrow("Size::sub: 2 - 12 would result in negative size");
  expect(Align.FOUR.clamp(Align.EIGHT,Align.MAX).bytes()).toBe(8n);
  expect(()=>Align.FOUR.clamp(Align.EIGHT,Align.ONE)).toThrow();
  const slots=new ArrayVec<Reg,1>(1);
  const full=Reg.f64(),unused=Reg.i64();
  expect(slots.try_push(full).ok).toBe(true);
  const rejected=slots.try_push(unused);
  expect(!rejected.ok&&rejected.error.element()).toBe(unused);
  expect(slots.as_slice()).toEqual([full]);
  const flags=ArgAttributes.from(ArgAttribute.InReg);
  expect(flags.regular).toEqual([64]);
  expect(flags.arg_ext).toBeNull();
  const saved=CastTarget.with_attrs(CastTarget.fromReg(full),flags);
  expect(saved.attrs).toBe(flags);
  expect(saved.rest.unit).toBe(full);
  if(false){
    // @ts-expect-error checked subtraction requires a Size
    hi.sub(2n);
    // @ts-expect-error bit flags are not the complete attribute record
    CastTarget.with_attrs(saved,ArgAttribute.InReg);
  }
});
test("register slots, complex layouts and saturated prefixes through a native caller",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-mips-aot-"));
  try{
    for(const key of entries)expect(auditProbe(work,join(output,id,key+".ts")).causes).toBe(0);
    const caller=join(import.meta.dir,"mips-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(jit.stdout.toString().trim().split("\n")).toEqual([
      "zst true","prefix 1 Float undefined Float 4n 0","prefix 0 undefined undefined Float 8n 0",
      "pad 0","prefix 0 undefined undefined Integer 4n 0","sign 1",
      "extend 64n","extend 64n","pad 0",
      "prefix 0 undefined undefined Float 4n 0","attr 64","reg Float 4n",
      "pad 0","prefix 0 undefined undefined Integer 4n 0","attr 64",
      "prefix 1 Float 8n Float 8n 0","pad 0","prefix 2 Integer undefined Integer 0n 0",
      "reg Integer 8n","prefix 0 undefined undefined Integer 8n 64","prefix 1 Float undefined Float 4n 0",
      "pad 0","uniform Integer 8n","uniform Integer 16n",
      "pad 0","prefix 0 undefined undefined Integer 16n 0","indirect",
      "pad 0","prefix 8 Float undefined Integer 16n 0","uniform Integer 8n",
      "indirect","pad 0","prefix 0 undefined undefined Integer 8n 0",
      "uniform Integer 8n","indirect"
    ]);
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

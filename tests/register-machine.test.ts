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
import {ArgAttributes,CastTarget,Reg} from "../output/rustc_target/src/callconv";
import {Signedness,Size} from "../output/rustc_abi/src/lib.receivers";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_target/src/callconv",entries=["riscv","loongarch"];
const read=(f:string)=>readFileSync(f,"utf8");

test("recursive register slots, guarded pairs, source widths and distinct constructor order",()=>{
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
        const altered=source.replaceAll("should_use_fp_conv_helper","收集欄位").replaceAll("avail_fprs","餘額").replace("餘額 = 8","餘額 = 12");
        expect(render(altered)).toContain("餘額=new MutU64(12n,true)");
        for(const [a,b] of [["offset_from_start + elem_layout.size * i","offset_from_start + elem_layout.size"],
          ["i.size().bits() == 32","i.size().bits() == 16"],["*avail_gprs % 2","*avail_gprs % 3"],
          ["let avail_gprs = 8","let avail_gprs = 18446744073709551616"],["Scalar(scalar)","Memory(scalar)"],
          ["*avail_fprs >= 2","*avail_fprs >= 1"],["CastTarget::offset_pair","CastTarget::pair"],
          ["LlvmAbi::Lp64f","LlvmAbi::Lp64d"],["fn_abi.args.iter_mut()","fn_abi.args.iter()"]]){
          expect(source).toContain(a);
          expect(()=>render(source.replace(a,b)),a).toThrow();
        }
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("offset pairs preserve both registers and optional extension copies the supplied value",()=>{
  const a=Reg.f32(),b=Reg.i64(),offset=Size.from_bytes(16n);
  const cast=CastTarget.offset_pair(a,offset,b);
  expect(cast.prefix.as_slice()).toEqual([a]);
  expect(cast.rest.unit).toEqual(b);
  expect(cast.rest_offset).toBe(offset);
  const attrs=ArgAttributes.new();
  const ext={signedness:Signedness.Signed,with_assumption:true};
  expect(attrs.ext(ext)).toBe(attrs);
  expect(attrs.ext(ext)).toBe(attrs);
  ext.with_assumption=false;
  expect(attrs.arg_ext?.with_assumption).toBe(true);
  expect(()=>attrs.ext(ext)).toThrow();
  if(false){
    // @ts-expect-error offsets require Size rather than a raw bigint
    CastTarget.offset_pair(a,4n,b);
    // @ts-expect-error direct extensions include their assumption bit
    attrs.ext({signedness:Signedness.Signed});
  }
});

test("pair and mixed register paths share a real caller without fallback",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-register-aot-"));
  try{
    for(const key of entries)expect(auditProbe(work,join(output,id,key+".ts")).causes).toBe(0);
    const caller=join(import.meta.dir,"register-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    const rows=["reg Float 4n","reg Float 4n","sign 1","Float 4n Integer","Float 4n Integer",
      "Integer 4n Float","Integer 4n Float","Float 4n Float","Float 4n Float","reg Integer 8n","reg Integer 8n",
      "Float 4n Float","Float 4n Float","reg Float 4n","reg Float 4n","true"];
    expect(jit.stdout.toString().trim().split("\n")).toEqual([...rows,...rows,"extend 64n"]);
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

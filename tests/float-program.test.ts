import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {abs,exp,intrinsics,is_nan,round,to_bits} from "../src/host-floats";
import {wordProgram} from "../src/host-word-program";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_gcc/tests/run/core-float";
const source=readFileSync(join(root,"compiler",id+".rs"),"utf8");
test("f32 rounding and bit conversion preserve signed zero, infinities and subnormals",()=>{
  expect(to_bits(-0)).toBe(0x80000000);
  expect(to_bits(intrinsics.fabs(-0))).toBe(0);
  expect(to_bits(2**-149)).toBe(1);
  expect(to_bits(-Infinity)).toBe(0xff800000);
  expect(to_bits(exp(-Infinity))).toBe(0);
  expect(to_bits(exp(0))).toBe(0x3f800000);
  expect(round(2**24+1)).toBe(2**24);
  expect(is_nan(abs(NaN))).toBe(true);
  expect(exp(5)).toBe(148.4131622314453);
});

test("numeric macro expansion binds the selected arm and validates every use",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-float-"));
  try{
    const entry="output/"+id+".ts",ts=readFileSync(join(root,entry),"utf8");
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
    const out=join(cwd,"out"),input=join(cwd,"src"),file=join(input,"f.rs");
    const other=source.replace("intrinsics;","intrinsics as intr;").replace("intrinsics::fabs","intr::fabs")
      .replaceAll("assert_biteq","same_encoding").replaceAll("Float","Single")
      .replace("test_abs();","test_abs(); same_encoding!(my_abs(-1.0), ONE);");
    await Bun.write(file,other);
    const cfg=hostCfg(),index=moduleIndex(input,out,cfg,new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:["f.rs"]});
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const run=(text:string)=>wordProgram(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver.recordIndex!,cfg);
    const otherTs=translate(other,target,resolver);
    expect(otherTs).toContain("intrinsics as intr");
    expect(otherTs).toContain("same_encoding(my_abs(-1.0), ONE)");
    for(const [a,b] of [
      ["std::f32::consts","std::f64::consts"],["intr::fabs","intr::unknown"],["consts::E","consts::UNKNOWN"],
      ["same_encoding!(inf","same_encoding!(missing"],["flt(0.0)","flt(0.0f64)"],
      ["== r.to_bits()","== l.to_bits()"],["(*a - *b)","(*b - *a)"],["1.0).exp(), EXP_APPROX","1.0).exp()"],
      ["= f32;","= f64;"],["1.0).exp()","1.0).other()"],["1.0).exp()","1.0).exp(2.0)"]
    ]){
      expect(other).toContain(a);
      expect(run(other.replace(a,b)),b).toBeUndefined();
    }
    await Bun.write(target,otherTs);
    await index.writePaths(new Map([[file,otherTs]]));
    for(const [path,config] of [[entry,"output/tsconfig.json"],[target,join(out,"tsconfig.json")]]){
      const {probe,causes,log}=buildProbe(cwd,path,config);
      expect(causes,log).toBe(0);
      for(const argv of [[process.execPath,resolve(root,path)],[probe]]){
        const child=Bun.spawnSync(argv,{cwd});
        expect(child.exitCode,child.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);

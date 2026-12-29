import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {should_panic} from "../src/compat";
import {auditProbe,buildProbe} from "./native-audit";
import * as suite from "../output/rustc_abi/src/tests";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_abi/src",file=join(compiler,id,"tests.rs"),target=join(output,id,"tests.ts");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("ABI test translation uses the real parent, typed assertions, exact values and bounded iterators",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-interval-clients-"));
  try{
    const provider=join(compiler,id,"wrapping_range.rs"),range=read(join(output,id,"wrapping_range.ts"));
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
      const to=db.target(file);
      const render=(s:string,code=range)=>translate(s,to,db.resolver(file,to,f=>f===provider?code:undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(target)).toEndWith(ts);
      if(arch==="x64")continue;
      expect(render(source.replaceAll("check(","核對(").replaceAll("size16","大尺寸").replace("[7], 1","[37], 1")))
        .toContain("核對([37n],1n,7n,7n)");
      for(const [a,b] of [["0..64","0..129"],["[50; 100]","[50; 4294967295]"],["[7], 1","["+(1n<<128n)+"], 1"],
        ["Align::ONE","Align::TWO"],["u8r, size1)","size1, size1)"],["start, end })","end, start })"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b)),a).toThrow();
      }
      expect(()=>render(source,range.replace("public contains_range(","public unknown("))).toThrow();
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("expected panics only catch matching errors and direct tests have native parity",()=>{
  expect(()=>should_panic(()=>{},"oops")).toThrow();
  expect(()=>should_panic(()=>{throw Error("oops")},"oops")).toThrow();
  expect(()=>should_panic(()=>{throw RangeError("oops")},"RangeError")).toThrow();
  suite.align_constants();
  suite.wrapping_range_smallest_range_containing_size_mismatch();
  suite.wrapping_range_smallest_range_containing();
  suite.wrapping_range_contains_range();
  const work=mkdtempSync(join(tmpdir(),"rc2ts-interval-aot-"));
  try{
    expect(auditProbe(work,target).causes).toBe(0);
    const caller=join(import.meta.dir,"interval-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(run.stdout.toString()).toContain("checked upstream integer range tests");
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

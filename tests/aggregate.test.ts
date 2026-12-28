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

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_abi/src/callconv",file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("recursive ABI classification keeps the public type brands and fallible calls",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-aggregate-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
      const to=db.target(file);
      const render=(s:string)=>translate(s,to,db.resolver(file,to,(f,probe)=>{
        if(f===file&&arch==="arm64")return probe?undefined:"";
        if(!f.endsWith(".rs"))return;
        const path=join(output,f.slice(compiler.length,-3)+".ts");
        return Bun.file(path).size?read(path):undefined;
      },true));
      const ts=render(source);
      expect(read(target)).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(render(source.replaceAll("from_fields_at","walk_fields").replace("scalable vectors","向量🐈"))).toContain("向量🐈");
      if(arch==="x64")continue;
      for(const [a,b] of [["layout.fields.offset(i)","layout.fields.offset(0)"],["!is_union","is_union"],
        ["field.trivial_abi","field.size"],["merge(field.homogeneous_aggregate(cx)?)?","merge(field.homogeneous_aggregate(cx)?)"],
        ["sized: false","sized: true"],["assert_eq!(start, Size::ZERO)","assert_eq!(start, total)"],
        ["variant_start)?","total)?"],["Homogeneous(Reg)","Homogeneous(Size)"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b)),a).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

test("real ARM caller, nested union, variants, SIMD, gaps, trivial fields and panic propagation",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-aggregate-aot-"));
  try{
    for(const entry of [target,join(output,id+".api.ts")])expect(auditProbe(work,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"aggregate-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(jit.stdout.toString().trim().split("\n")).toEqual(["Float 8n","indirect","Vector 16n",
      "Integer","Float","Integer","Float","err","Vector","empty","err","Integer","Float","err","err","Float","Integer","err"]);
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

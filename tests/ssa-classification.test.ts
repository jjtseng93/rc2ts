import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {CollectedIndexVec} from "../src/collection-project";
import {buildProbe} from "./native-audit";
import {Context} from "./ssa-classification-aot";
import {analyze,SsaKind} from "../output/rustc_codegen_cranelift/src/analyze";

const root=resolve(import.meta.dir,".."),src=join(root,"compiler");
const path="rustc_codegen_cranelift/src/analyze",file=join(src,path+".rs");
const read=(path:string)=>readFileSync(path,"utf8");
test("classification follows borrowed MIR, indexed collection and actual layout methods",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-classify-"));
  try{
    const rs=read(file),targets=sourceOptions(["--compiler-targets"]).targets;
    const dep=join(dir,"cranelift-codegen-0.138.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="cranelift-codegen"\nversion="0.138.0"\nedition="2024"\n');
    await Bun.write(join(dep,"src/lib.rs"),"pub mod ir;");
    await Bun.write(join(dep,"src/ir/mod.rs"),"pub mod types; pub use types::Type;");
    await Bun.write(join(dep,"src/ir/types.rs"),"pub struct Type(u16);");
    for(const arch of ["arm64","x64"]){
      const dest=join(dir,arch),m=moduleIndex(src,dest,hostCfg(arch),undefined,"../rust/library",[dep],undefined,undefined,undefined,targets);
      const target=m.target(file);
      const run=(text:string)=>translate(text,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(join(root,"output",path+".ts"))).toEndWith(ts);
      await m.writePaths(new Map([[file,ts]]));
      expect(read(join(dest,path+".imports.ts"))).toBe(read(join(root,"output",path+".imports.ts")));
      const alt=run(rs.replaceAll("SsaKind","Storage").replaceAll("MaybeSsa","Register")
        .replaceAll("flag_map","flags").replaceAll("place_and_rval","assignment")
        .replace("Rvalue::Ref(_, _, place) | Rvalue::RawPtr(_, place)","Rvalue::RawPtr(_, place) | Rvalue::Ref(_, _, place)"));
      expect(alt).toContain("Storage.Register");
      expect(alt).toContain("flags.set(place.local, Storage.NotSsa)");
      expect(alt).toContain("Rvalue.RawPtr(assignment[1]) ?? Rvalue.Ref(assignment[1])");
      for(const [key,value] of [
        ["SsaKind::MaybeSsa &&","SsaKind::MaybeSsa ||"],["fx.clif_pair_type","fx.other_method"],
        ["flag_map[place.local]","flag_map[other.local]"],["&place_and_rval.1","&place_and_rval.0"],
        ["Ref(_, _, place)","Ref(place, _, _)"],["RawPtr(_, place)","RawPtr(_, rhs)"],
        ["|_| SsaKind::MaybeSsa","|_| SsaKind::Unknown"],["stmt.kind","stmt.payload"],
        ["map(|_|","filter(|_|"],["use crate::prelude::*","use crate::other::*"],
      ])expect(()=>run(rs.replace(key,value)),key).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("indexed collection is lazy and assigned locals keep Rust's bounds",()=>{
  const rows=new CollectedIndexVec<number,number>([7,0,2]);
  const order:number[]=[];
  const values=rows.iter().map(n=>{order.push(n);return n*2;});
  expect(order).toEqual([]);
  const doubled=values.collect(CollectedIndexVec<number,number>);
  expect(order).toEqual([7,0,2]);
  expect(doubled.raw).toEqual([14,0,4]);
  expect(()=>values.collect(CollectedIndexVec<number,number>)).toThrow();
  expect(rows.raw).toEqual([7,0,2]);
  for(const bad of [-1,NaN,0.5,3,2**32])expect(()=>doubled.set(bad,1)).toThrow(RangeError);
  const fx=new Context();
  expect(analyze(fx).raw).toEqual(Array(4).fill(SsaKind.MaybeSsa));
  fx.add([{tag:"Assign",pair:[{local:0},{tag:"RawPtr",place:{local:4}}]}]);
  expect(()=>analyze(fx)).toThrow(RangeError);
});

test("two block analysis keeps the order of scalar and pair checks in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-classify-"));
  try{
    const entry=join(import.meta.dir,"ssa-classification-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("0,1,1,0/3/2");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

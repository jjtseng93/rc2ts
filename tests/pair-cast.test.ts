import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {CastTy,mir_cast_kind} from "../output/rustc_middle/src/ty/cast";
import {mir,ty} from "../output/rustc_middle/src/ty/cast.imports";
import type {Kind} from "../output/rustc_middle/src/ty/@cast";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
test("paired alternatives resolve the borrowed type, syntax enum, and each predicate",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-choice-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const rel="rustc_middle/src/ty/cast",file=join(compiler,rel+".rs"),dest=index.target(file);
    const source=readFileSync(file,"utf8"),r=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,r);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(source.replaceAll("CastTy","Choice").replaceAll("is_int_like","like_integer"))).toContain("Choice.like_integer");
    expect(run(source.replace("FloatToFloat","FloatToInt"))).toContain("Some(CastTy.Float), Some(CastTy.Float), mir.CastKind.FloatToInt");
    for(const [from,to] of [
      ["is_payloadfree()","is_unknown()"],["ty::InferTy::FloatVar","ty::InferTy::Unknown"],
      ["ty::Int(_)","ty::Int(_, _)"],["mir::CastKind::IntToFloat","mir::CastKind::PointerCoercion"],
      ["ty::TypeAndMut { ty, mutbl }","ty::TypeAndMut { mutbl, ty }"],
      ["Some(CastTy::Ptr(_))","Some(CastTy::Ptr)"],["from.is_int_like()","from.nonexistent()"],
      ["rustc_span::bug","other::bug"],["ty::Uint(_)","ty::Float(_)"],
    ]){
      expect(source).toContain(from);
      expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("inferred numeric kinds, short-circuit guards, raw pointers and failed classifications",()=>{
  const input=(k:Kind<void>)=>({kind:()=>k});
  const rest={Adt:null,RawPtr:null};
  const boolean=input({...rest,data:null,tag:ty.Bool});
  const f=input({...rest,data:{tag:ty.InferTy.FloatVar,data:2},tag:ty.Infer});
  expect(CastTy.from_ty(f)).toBe(CastTy.Float);
  expect(CastTy.from_ty(input({...rest,data:{tag:ty.InferTy.TyVar,data:3},tag:ty.Infer}))).toBeNull();
  const int=input({...rest,data:3,tag:ty.Uint});
  expect(CastTy.from_ty(int)).toBe(0);
  expect(mir_cast_kind(boolean,int)).toEqual({tag:"IntToInt"});
  expect(mir_cast_kind(f,int)).toEqual({tag:"FloatToInt"});
  const nonEnum=input({tag:ty.Adt,Adt:{v0:{
    is_enum:()=>false,is_payloadfree(){throw Error("unexpected guard evaluation");},
  },v1:[]},RawPtr:null,data:null});
  expect(CastTy.from_ty(nonEnum)).toBeNull();
  expect(()=>mir_cast_kind(nonEnum,boolean)).toThrow("non-castable");
  expect(()=>mir_cast_kind(boolean,f)).toThrow("non-castable");
  for(const mutbl of [0,1] as const){
    const p=CastTy.from_ty(input({tag:ty.RawPtr,Adt:null,RawPtr:{v0:int,v1:mutbl},data:null}));
    if(!p||typeof p!=="object")throw Error("missing pointer");
    expect(p.tag).toBe(CastTy.Ptr);
    expect(p.v0.ty).toBe(int);
    expect(p.v0.mutbl).toBe(mutbl);
  }
  expect(()=>Reflect.apply(mir.unit,null,[mir.CastKind.PointerCoercion])).toThrow("expected a unit");
});

test("numeric discriminants produce compatible MIR string tags in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-choice-"));
  try{
    for(const key of ["rustc_middle/src/ty/cast","rustc_middle/src/ty/cast.imports",
      "rustc_middle/src/mir/syntax.units.CastKind","rustc_type_ir/src/ty_kind.tags.TyKind.InferTy"]){
      const audit=auditProbe(dir,join(out,key+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"pair-cast-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(["IntToInt","PointerExposeProvenance","PointerExposeProvenance",
        "PointerWithExposedProvenance","FnPtrToPtr","PtrToPtr","FloatToInt","IntToFloat","FloatToFloat","IntToInt","true 1",""].join("\n"));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

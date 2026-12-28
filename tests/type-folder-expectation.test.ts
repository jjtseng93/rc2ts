import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {Expectation as E,try_structurally_resolve_and_adjust_for_branches as adjust,rvalue_hint,only_has_type,to_option,coercion_target_type} from "../output/rustc_hir_typeck/src/expectation";
import type {FnCtxt,Kind,Ty} from "../output/rustc_hir_typeck/src/expectation.types";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_hir_typeck/src/expectation";
test("type hint matches preserve declared variants, resolvers, comments and lazy fallback",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-hints-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    await index.writePaths(new Map([[file,ts]]),true);
    for(const name of [rel+".types","rustc_middle/src/traits/mod.cause","rustc_middle/src/traits/mod.cause.inputs"]){
      expect(readFileSync(join(dir,name+".ts"),"utf8")).toEqual(readFileSync(join(out,name+".ts"),"utf8"));
    }
    const swapped=source.replace("ExpectCastableToType(ty) | ExpectHasType(ty)","ExpectHasType(ty) | ExpectCastableToType(ty)");
    expect(run(swapped.replaceAll("only_has_type","hard_hint"))).toContain("return hard_hint(self, fcx) ??");
    expect(run(swapped)).toContain('case "ExpectHasType": case "ExpectCastableToType"');
    for(const [from,to] of [
      ["super::Expectation::*","other::Expectation::*"],["Copy, Clone","Clone"],
      ["ExpectCastableToType(Ty<'tcx>)","ExpectCastableToType(Span)"],
      ["!ety.is_ty_var()","ety.is_ty_var()"],["def_span(adt_def.did())","def_span(fcx.body_def_id)"],
      ["ObligationCause::misc","ObligationCause::dummy"],["ty.skip_normalization()","ty.skip_norm_wip()"],
      ["ty::Slice(_)","ty::Array(_)"],["ExpectCastableToType(ty) | ExpectHasType(ty)","ExpectHasType(ty)"],
      ["ExpectHasType(fcx.deeply_resolve","ExpectCastableToType(fcx.deeply_resolve"],
      ["self.only_has_type(fcx)","self.to_option(fcx)"],["next_ty_var(span)","next_ty_var(dummy)"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("type checking keeps hard constraints distinct from casts and unsized tails",()=>{
  const value=(k:Kind):Ty<unknown>=>({kind:()=>k,is_ty_var:()=>k.tag==="Infer"});
  const infer=value({tag:"Infer"}),resolved=value({tag:"Int"});
  let next=0,skipped=0,obligations=0;
  const ctx:FnCtxt<unknown,unknown>={
    body_def_id:{local_def_index:7},
    tcx:{
      def_span(id){return BigInt("krate" in id?id.index:id.local_def_index)},
      struct_tail_raw(ty,cause,normalize,step){
        expect(cause.span).toBe(7n);expect(cause.code.code).toBeNull();
        step();return normalize({skip_normalization(){skipped++;return ty}});
      }
    },
    deeply_resolve_ignoring_regions_with_obligations(ty){obligations++;return ty},
    deeply_resolve_ignoring_regions(ty){return ty===infer?resolved:ty},
    next_ty_var(span){expect(span).toBe(13n);next++;return infer}
  };
  for(const tag of ["Slice","Str","Dynamic"] as const)expect(rvalue_hint(ctx,value({tag})).kind).toBe("ExpectRvalueLikeUnsized");
  expect(rvalue_hint(ctx,resolved).kind).toBe("ExpectHasType");
  expect(skipped).toBe(4);
  const hard=E.ExpectHasType(infer),cast=E.ExpectCastableToType(infer),loose=E.ExpectRvalueLikeUnsized(infer);
  expect(adjust(hard,ctx)).toBe(E.NoExpectation);
  expect(adjust(cast,ctx)).toBe(E.NoExpectation);
  expect(adjust(loose,ctx)).toEqual(loose);
  expect(adjust(E.ExpectHasType(resolved),ctx).data).toBe(resolved);
  expect(obligations).toBe(2);
  expect(to_option(E.NoExpectation,ctx)).toBeNull();
  for(const hint of [cast,hard,loose])expect(to_option(hint,ctx)).toBe(resolved);
  expect(only_has_type(cast,ctx)).toBeNull();
  expect(coercion_target_type(hard,ctx,0n)).toBe(resolved);
  expect(next).toBe(0);
  expect(coercion_target_type(loose,ctx,13n)).toBe(infer);
  expect(next).toBe(1);
});

test("JIT and Native use the same ADT span, obligation and inference paths",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-hints-aot-"));
  try{
    for(const suffix of [".ts",".types.ts"]){
      const r=auditProbe(dir,join(out,rel+suffix));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-expectation-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual(["8n","577n","ExpectRvalueLikeUnsized ExpectHasType","NoExpectation Adt","next 4n","Adt Infer"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

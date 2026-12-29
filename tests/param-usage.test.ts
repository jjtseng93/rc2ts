import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {Cx,Frame,id,run,type,report} from "./param-usage-aot";
import {LanguageItems} from "../output/rustc_attr_ir/src/lang_items";
import {deduced_param_attrs} from "../output/rustc_mir_transform/src/deduce_param_attrs";
import {ty,OptLevel,type Local} from "../output/rustc_mir_transform/src/deduce_param_attrs.api";
import type {TyCtxt,TypingEnv} from "../output/rustc_middle/src/middle/@deduced_param_attrs";
import {onTrace} from "../src/flow";

test("MIR parameter usage validates exclusions, visitor order, flag combinations and tail defaults",()=>
  verifyPass("deduce_param_attrs",(source,gen)=>{
    const renamed=gen(source.replaceAll("DeduceParamAttrs","推斷參數屬性")
      .replaceAll("as_param","作為參數").replaceAll("fn_ty","函式類型").replace(/\bdeduce\b/g,"推斷器"));
    expect(renamed).toContain("[...推斷器.usage]");
    for(const name of ["推斷參數屬性","作為參數","函式類型"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["body.arg_count + 1","body.arg_count"],["UsageSummary::SHARED_BORROW","UsageSummary::MUTATE"],
      ["!place.is_indirect_first_projection()","place.is_indirect_first_projection()"],
      ["self.super_terminator(terminator, location);",""],["!tcx.is_mir_available","tcx.is_mir_available"],
      ["tcx.sess.opts.incremental.is_some()","tcx.sess.opts.incremental.is_none()"],
      ["always: true","always: false"],["last.is_default()","!last.is_default()"],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

const expected="4,10,12,1,12,0,12,0|";

test("skip unprofitable or unavailable bodies before optimized_mir and ignore spread arguments",()=>{
  const cx=new Cx();
  cx.sess.opts.optimize=OptLevel.No;
  expect(run(cx)).toBe("");
  cx.sess.opts.optimize=OptLevel.More;
  cx.sess.opts.incremental="增量🦀";
  expect(run(cx)).toBe("");
  cx.sess.opts.incremental=null;
  const items=cx.items;
  cx.items=LanguageItems.new();
  expect(run(cx)).toBe("");
  cx.items=items;
  cx.available=false;
  expect(run(cx)).toBe("");
  cx.available=true;
  cx.always=true;
  expect(run(cx)).toBe("");
  cx.always=false;
  cx.value=type({tag:ty.FnDef},[type({tag:ty.Int}),type({tag:ty.Tuple,Tuple:[]})]);
  expect(run(cx)).toBe("");
  expect(cx.requests).toBe(0);
  cx.value=type({tag:ty.FnDef},[type({tag:ty.Tuple,Tuple:[type({tag:ty.Int})]})]);
  cx.body.spread_arg=1 as Local;
  expect(run(cx)).toBe("");
  expect(cx.requests).toBe(1);
  cx.body=new Frame(false);
  expect(run(cx)).toBe(expected.slice(0,-1));
});

test("real parameter attributes distinguish shared borrows, move paths and drop obligations",()=>{
  const records:string[]=[],stop=onTrace(e=>records.push(e.pattern));
  try{expect(report()).toBe(expected);}finally{stop();}
  expect(records).toEqual(["?deduce.usage","?deduce.usage"]);
  const attrs=deduced_param_attrs(new Cx(),id);
  const tcx:TyCtxt<1>={arena:{dropless:{alloc<T>(v:T){return v;}}}},env={} as TypingEnv<1>;
  const plain={needs_drop(){return false;},is_freeze(){return true;}};
  const special={needs_drop(){return true;},is_freeze(){return false;}};
  expect(attrs[1].read_only(tcx,env,plain)).toBe(true);
  expect(attrs[1].read_only(tcx,env,special)).toBe(false);
  expect(attrs[3].captures_none(tcx,env,plain)).toBe(true);
  expect(attrs[3].captures_none(tcx,env,special)).toBe(false);
  expect(attrs[4].captures_none(tcx,env,plain)).toBe(false);
  expect(attrs[5].captures_none(tcx,env,plain)).toBe(true);
});
test("usage visitor runs with the translated flag records and edit queue",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-usage-"));
  try{
    for(const name of ["rustc_middle/src/middle/deduced_param_attrs",
        "rustc_mir_transform/src/deduce_param_attrs","rustc_mir_transform/src/deduce_param_attrs.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["param-usage-aot.ts","param-usage-mixed-aot.ts","param-usage-fields-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

import * as base from "../output/rustc_middle/src/mir/visit.walk";
import * as fields from "../output/rustc_mir_transform/src/check_mut_restriction.api";
import * as params from "../output/rustc_mir_transform/src/deduce_param_attrs.api";

test("different MIR input contracts specialize the visitor but reuse upstream enums",()=>{
  expect(fields.Visitor).toBe(base.Visitor);
  expect(params.Visitor).not.toBe(base.Visitor);
  expect(params.MutatingUseContext).toBe(base.MutatingUseContext);
  expect(params.NonMutatingUseContext).toBe(base.NonMutatingUseContext);
});

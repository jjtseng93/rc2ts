import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyItems} from "../src/body-module";
import {onTrace,type TraceEvent} from "../src/flow";
import {optionItems} from "../src/option-body";
import {variants} from "../src/record-fields";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {DefKind} from "../output/rustc_hir/src/def.DefKind";
import type {CanonicalUserType} from "../output/rustc_mir_build/src/thir/@util";
import {auditProbe,buildProbe} from "./native-audit";
import {runLookup} from "./lookup-aot";

const root=resolve(import.meta.dir,".."),id="rustc_mir_build/src/thir/util";
const read=(path:string)=>readFileSync(join(root,path),"utf8");
const rs=read("compiler/"+id+".rs"),ts=read("output/"+id+".ts");

test("option query lowering follows bindings, patterns and messages across renamed and multiple functions",()=>{
  const def=variants(rustTokens("Ctor(A,B),Struct,Enum,Union,Variant,Const"));
  function emit(text:string){
    const m=bodyItems(rustTokens(text,"docs"));
    const {lines}=optionItems(m,{input:"Adt",write:"TypeOf",def,tuple:name=>["Adt","FnDef"].includes(name)?2:false});
    return lines.join("\n");
  }
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
  expect(ts).toContain(emit(rs).trim());
  const changed=rs.replace("user_args_applied_to_ty_of_hir_id","lookup_type")
    .replaceAll("adt_def","owner").replaceAll("user_ty","entry").replaceAll("DefKind::Enum","DefKind::Const");
  const result=emit(rs+changed.slice(changed.indexOf("pub(crate) fn")));
  expect(result).toContain("export function lookup_type");
  expect(result).toContain("entry.value.kind.v0 = owner.did()");
  expect(result).toContain("DefKind.Const");
  for(const input of [
    rs.replace("DefKind::Ctor(..)","DefKind::Ctor"),
    rs.replace("get(hir_id)?","get(tcx)?"),
    rs.replace("get(hir_id)?","get(hir_id)"),
    rs.replace("adt_def.did()","adt_def.other()"),
    rs.replace("ty::FnDef","ty::Missing"),
    rs.replace("let mut user_ty","let user_ty"),
    rs.replace("DefKind::Struct","Other::Struct"),
    rs.replace("Some(user_ty)","Some(ty)"),
    rs.replace("user_ty.value.kind","user_ty.other.kind"),
    rs.replace("ty: {:?}","ty: {}"),
  ])expect(()=>emit(input)).toThrow();
});

test("Copy keeps all payload slots, the source table and the original debug trace intact",()=>{
  for(const kind of [DefKind.Ctor,DefKind.Struct,DefKind.Enum,DefKind.Union,DefKind.Variant]){
    const log:string[]=[];
    runLookup(log,"Adt",kind,"TypeOf");
    expect(log).toEqual(["table","get","node_type","kind","def_kind","did"]);
  }
  const events:TraceEvent[]=[],stop=onTrace(e=>events.push(e));
  try{
    const log:string[]=[];
    runLookup(log,"Adt",DefKind.Fn,"None");
    expect(log).toEqual(["table","get"]);
    expect(events).toHaveLength(0);
    const before=runLookup([],"Adt",DefKind.Struct,"TypeOf");
    if(!before)throw Error("missing original id");
    expect(events[0].pattern).toContain("user_ty={:?}");
    const traced=events[0].value as CanonicalUserType<1>;
    expect(traced.value.kind.v0).toBe(before);
    expect(()=>runLookup([],"Adt",DefKind.Const,"TypeOf")).toThrow("assertion failed");
    expect(()=>runLookup([],"Bool",DefKind.Const,"TypeOf")).toThrow("should not have user provided type");
    for(const kind of ["Adt","FnDef"] as const){
      const log:string[]=[];
      runLookup(log,kind,DefKind.Fn,kind==="Adt"?"Ty":"TypeOf");
      expect(log).toEqual(["table","get","node_type","kind"]);
    }
  }finally{stop();}
});

test("query, variant tags and a real caller run without native causes",()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-lookup-"));
  try{
    for(const file of [id,"rustc_hir/src/def.DefKind"])expect(auditProbe(cwd,"output/"+file+".ts").causes).toBe(0);
    const {probe,causes}=buildProbe(cwd,"tests/lookup-aot.ts");
    expect(causes).toBe(0);
    const result=Bun.spawnSync([probe],{cwd});
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString().trim()).toBe("table get node_type kind def_kind did table get node_type kind table get node_type kind table get");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);

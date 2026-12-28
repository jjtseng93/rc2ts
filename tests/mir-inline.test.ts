import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import {inlineChecks} from "../src/inline-lint";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {runValidation} from "./mir-inline-aot";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
const name="rustc_mir_transform/src/check_inline";
const read=(f:string)=>readFileSync(join(root,f),"utf8");

test("the fallible methods keep names, calls, operands and UTF-8 messages",()=>{
  const source=read("compiler/"+name+".rs"),out=read("output/"+name+".ts");
  expect(similarity(source,out)).toBeGreaterThanOrEqual(0.6);
  expect(out).toContain(".and_then(_ => is_inline_valid_on_body(tcx, body))");
  expect(out).toContain("flags.contains(CodegenFnAttrFlags.COLD)");
  const fields=read("output/rustc_attr_ir/src/data_structures.AttributeKind.ts");
  expect(fields).toContain("Force: recordFields(");
  expect(fields).toContain("ExportName: fields(");
  expect(out).toContain("const RustcNoMirInline = "+AttributeKind.RustcNoMirInline+";");
  const check=(text:string)=>inlineChecks(rustTokens(text,"docs"));
  const changed=check(source.replaceAll("def_id","callee_id")
    .replace("rustc_hir::callee_id","rustc_hir::def_id").replace("source.callee_id","source.def_id")
    .replaceAll("CheckForceInline","Validate").replace("C variadic","檢查🦀"));
  expect(changed?.a.id).toBe("callee_id");
  expect(changed?.a.unit).toBe("Validate");
  expect(changed?.messages[1]).toBe('"檢查🦀"');
  for(const [before,after] of [
    ["tcx.type_of(def_id)","tcx.type_of(other)"],["!def_id.is_local()","def_id.is_local()"],
    ["tcx.def_span(def_id)","tcx.new_span(def_id)"],[".any(",".all("],
    ["intrinsic.must_be_overridden","intrinsic.is_const"],["rustc_hir::def_id","other::def_id"],
    ["Err(\"cold\")","Err(maybe())"],["TerminatorKind::TailCall","TerminatorKind::Call"],
    ["ty::Closure(_, args)","ty::Coroutine(_, args)"],["#[rustc_no_mir_inline]","no_mir"],
  ]){
    const text=source.replace(before,after);
    expect(text).not.toBe(source);
    if(after==="no_mir")expect(check(text)?.messages[0]).toBe('"no_mir"');
    else expect(()=>check(text)).toThrow();
  }
});

test("return the first rejection without touching later queries or later blocks",()=>{
  const all=Array.from({length:11},(_,i)=>runValidation(i));
  expect(all.map(x=>x.errors.at(0)?.reason)).toEqual([
    undefined,undefined,undefined,"#[rustc_no_mir_inline]","C variadic","C variadic",undefined,
    "cold","callee is an intrinsic without fallback body","can't inline functions with tail calls",undefined,
  ]);
  expect(all[0].trace).toEqual(["owner"]);
  expect(all[1].trace).toEqual(["owner","local"]);
  expect(all[2].trace).toEqual(["owner","local","codegen"]);
  for(const i of [3,4,5,7,8])expect(all[i].trace).not.toContain("body");
  expect(all[3].trace).not.toContain("type");
  expect(all[5].trace).not.toContain("flags");
  expect(all[6].trace).toContain("closure");
  expect(all[7].trace).not.toContain("sig");
  expect(all[9].trace.slice(-2)).toEqual(["Goto","TailCall"]);
  expect(all[10].trace.at(-1)).toBe("Unreachable");
  expect(all[9].errors[0].callee).toBe("外層::函式🦀");
});

test("mixed definition and body checks in JIT and Native AOT",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-mir-inline-"));
  try{
    const entry="tests/mir-inline-aot.ts",build=buildProbe(tmp,entry);
    expect(build.causes,build.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,entry],{cwd:root});
    const native=Bun.spawnSync([build.probe],{cwd:tmp});
    expect(jit.exitCode).toBe(0);
    expect(native.exitCode).toBe(0);
    expect(native.stdout.toString()).toBe(jit.stdout.toString());
    expect(native.stdout.toString()).toContain("Goto,TailCall can't inline");
  }finally{rmSync(tmp,{force:true,recursive:true});}
},120000);

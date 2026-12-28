import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {borrowLint} from "../src/borrow-lint";
import {hostCfg,rustTokens} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {runBorrow} from "./mir-borrow-aot";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const file=join(compiler,"rustc_mir_transform/src/check_packed_ref.rs"),source=readFileSync(file,"utf8");

test("borrow visitors bind the actual shared pass, query and diagnostic on both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-borrow-"));
  try{
    const options=sourceOptions(["--compiler-targets"]);
    options.crateSources=await passSources(dir);
    for(const arch of ["arm64","x64"]){
      const index=translationIndex(compiler,join(root,"output"),hostCfg(arch),options);
      const target=index.target(file);
      const resolver=index.resolver(file,target,dep=>{
        const path=index.target(dep);
        if(existsSync(path))return readFileSync(path,"utf8");
      },true);
      const ts=translate(source,target,resolver);
      expect(readFileSync(target,"utf8")).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("which it");
      expect(ts).toContain("of body.basic_blocks.iter_enumerated()");
      expect(ts).toContain("emit_err<diagnostics.UnalignedPackedRef>");
      const emit=(s:string)=>borrowLint(rustTokens(s,true),resolver.recordIndex!);
      const changed=emit(source.replaceAll("CheckPackedRef","CheckReferences")
        .replaceAll("PackedRefChecker","ReferenceVisitor").replaceAll("checker","walker")
        .replaceAll("typing_env =","env =").replaceAll("tcx, typing_env","tcx, env")
        .replaceAll("typing_env:","env:").replaceAll("self.typing_env","self.env")
        .replace("builtin derive created an unaligned reference","內部錯誤🦀"));
      expect(changed).toContain("class CheckReferences");
      expect(changed).toContain("walker = new ReferenceVisitor(body, tcx, env)");
      expect(changed).toContain('span_bug(source_info.span, "內部錯誤🦀")');
      for(const [before,after] of [[".is_borrow()",".is_drop()"],["(bb, data);","(data, bb);"],
        ["util::place_unalignment","util::most_packed_projection"],["*place)","*context)"],
        ["pack.bytes()","pack.bits()"],[".is_builtin_derived(impl_def_id)",".is_builtin_derived(def_id)"],
        ["span: source_info.span","span: source_info.invalid"],[".source_info(location)",".source_info(place)"],
        ["rustc_span::span_bug","crate::span_bug"],[".iter_enumerated()",".iter()"]]){
        const input=source.replace(before,after);
        expect(input).not.toBe(source);
        expect(emit(input)).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},180000);

test("shared and mutable borrows diagnose the correct location, ignoring fake borrows and stores",()=>{
  const normal=runBorrow(false,false,true);
  expect(normal.log).toEqual(["env","pull","span1.0","lookup","pull","span2.0","lookup"]);
  expect(normal.errors.map(e=>[e.ty_descr,e.align])).toEqual([["結構🦀",1n],["結構🦀",1n]]);
  expect(runBorrow(true,false,false).log).toEqual(["env","pull","pull"]);
  const derived=runBorrow(false,true,true);
  expect(derived.log.filter(s=>s==="derive")).toHaveLength(2);
  const span={lo:34,hi:43} as import("../output/rustc_middle/src/mir/mod.walk").Span & {lo:number;hi:number};
  let bug:unknown;
  try{runBorrow(true,true,true,span);}catch(e){bug=e;}
  expect(bug).toBeInstanceOf(Error);
  expect((bug as Error).message).toBe("builtin derive created an unaligned reference at byte 34");
  expect((bug as Error).cause).toEqual(span);
});

test("the complete walker and alignment query agree under JIT and native AOT",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-mir-borrow-"));
  try{
    const entry="tests/mir-borrow-aot.ts",build=buildProbe(tmp,entry);
    expect(build.causes).toBe(0);
    const jit=Bun.spawnSync([process.execPath,entry],{cwd:root});
    const native=Bun.spawnSync([build.probe],{cwd:tmp});
    expect(jit.exitCode).toBe(0);
    expect(native.exitCode).toBe(0);
    expect(native.stdout.toString()).toEqual(jit.stdout.toString());
    expect(native.stdout.toString()).toContain("span2.0 lookup derive 2");
  }finally{rmSync(tmp,{force:true,recursive:true});}
},120000);

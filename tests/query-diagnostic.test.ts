import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyItems} from "../src/body-module";
import {diagnosticItems} from "../src/diagnostic-query";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {tupleCases} from "../src/tuple-cases";
import {auditProbe,buildProbe} from "./native-audit";
import {check} from "./query-diagnostic-aot";

const id="rustc_hir_analysis/src/coherence/unsafety",read=(path:string)=>readFileSync(resolve(import.meta.dir,"..",path),"utf8");
const rs=read("compiler/"+id+".rs"),ts=read("output/"+id+".ts");
const view={
  domains:new Map([["ImplPolarity",["Positive","Negative"]],["Safety",["Safe","Unsafe"]]]),
  variant(path:string[]){return {type:path.at(-2)??"ImplPolarity",name:path.at(-1)!};},
  code(id:string){return Number(id.slice(1));},
};
test("diagnostic queries resolve arguments, tuple patterns and message literals",()=>{
  const emit=(input:string)=>diagnosticItems(bodyItems(rustTokens(input,"docs")),view).join("\n");
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
  expect(ts).toContain(emit(rs).trim());
  const other=emit(rs.replace("check_item","check_trait").replaceAll("unsafe_attr","attr")
    .replace("E0199","E0123").replace("BytePos(7)","BytePos(9)").replace("may_dangle","🧶🧵"));
  expect(other).toContain("function check_trait");
  expect(other).toContain("let attr =");
  expect(other).toContain("const E0123 = 123;");
  expect(other).toContain("BytePos(span.lo() + 9)");
  expect(other).toContain("🧶🧵");
  for(const [from,to] of [["Safety::Safe, None","Safety::Safe, Some(_)"],["Safety::Unsafe, Positive","Safety::Other, Positive"],
    ["generics_of(def_id)","generics_of(trait_def.def_id)"],["trait_def.safety","trait_def.missing"],
    ["trait_ref.print_trait_sugared()","trait_ref"],["implementing the trait","implementing {} the trait"],["BytePos(7)","BytePos(4294967296)"]]){
    expect(()=>emit(rs.replace(from,to))).toThrow(SyntaxError);
  }
});

test("tuple match supports an ordered exhaustive union of enum and optional cases",()=>{
  const types=[{ts:"x",type:"Safety"},{ts:"y",type:"?string"}];
  const patterns=["(Safety::Safe,Some(value))","(Safety::Unsafe,_) | (_,None)"].map(p=>rustTokens(p));
  const arms=tupleCases(types,patterns,view);
  expect(arms[0].bindings.get("value")).toEqual({type:"string",ts:"y"});
  expect(arms[1].test).toBe('x === "Unsafe" || y === null');
  expect(()=>tupleCases(types,patterns.slice(0,1),view)).toThrow("incomplete");
  expect(()=>tupleCases(types,[...patterns,patterns[0]],view)).toThrow("unreachable");
});

test("all trait and implementation polarities, safety combinations and generic attributes",()=>{
  for(const trait of ["Unsafe","Safe"] as const)for(const impl of ["Unsafe","Safe"] as const)for(const dangle of [false,true]){
    const r=check(trait,impl,"Positive",dangle);
    const code=impl==="Unsafe"?(trait==="Safe"&&!dangle?199:0):trait==="Unsafe"?200:dangle?569:0;
    expect(r.code).toBe(code);
    expect(r.lookups).toBe(code===199?2:Number(!!code));
    if(code){
      expect(r.start).toBe(11);
      expect(r.end).toBe(code===199?18:11);
      expect(r.applicability).toBe(code===199?"MachineApplicable":"MaybeIncorrect");
      expect(r.replacement).toBe(code===199?"":"unsafe ");
      expect(r.message).toContain(code===569?"#[may_dangle]":"測試🌕");
    }
    expect(check(trait,impl,"Negative",dangle).emitted).toBe(false);
  }
  expect(()=>check("Unsafe","Unsafe","Negative",true,false,false,false)).toThrow("unsafe negative impl");
  expect(check("Safe","Safe","Positive",false,true,true).note).toContain("for `T🧶` because it has unsafe fields");
  expect(check("Unsafe","Safe","Positive",false,true,false).emitted).toBe(false);
  expect(check("Safe","Safe","Positive",true).note).toContain("Review the trait documentation");
});

test("native diagnostics and generated language items execute without causes",()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-trait-query-"));
  try{
    for(const file of [id,"rustc_attr_ir/src/lang_items.LangItem"])expect(auditProbe(cwd,"output/"+file+".ts").causes).toBe(0);
    const {probe,causes}=buildProbe(cwd,"tests/query-diagnostic-aot.ts");
    expect(causes).toBe(0);
    const result=Bun.spawnSync([probe],{cwd});
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString().trim().split("\n")).toEqual([
      "implementing the trait `測試🌕` is not unsafe","569",check("Safe","Safe","Positive",false,true,true).note,"false"
    ]);
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);

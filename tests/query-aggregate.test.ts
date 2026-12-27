import {expect,test} from "bun:test";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {hostCfg} from "../src/rust";
import {translationIndex} from "../src/main";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {FxIndexMap} from "../src/host-index";
import {auditProbe,buildProbe} from "./native-audit";

test("entry initialization stays lazy, retains object keys by value and shares a mutable slot",()=>{
  const table=FxIndexMap.default<{a:number},{count:number}>();
  const key={a:1},entry=table.entry(key);
  key.a=2;
  const value=entry.or_insert_with(()=>({count:0}));
  table.entry(key).or_insert_with(()=>({count:9}));
  table.entry({a:1}).or_insert_with(()=>{throw Error("unexpected initializer")}).count++;
  expect(value.count).toBe(1);
  expect([...table.values()]).toEqual([{count:1},{count:9}]);
});

const caller=`
import {check_glob_and_list_delegations_target_expr as check} from "./rustc_passes/src/delegation";
import type {TyCtxt,Span} from "./rustc_passes/src/delegation.imports";
class Id{constructor(readonly local_def_index:number){}}
const ids=[0,1,2,3,4,5,6,7,8].map(local_def_index=>new Id(local_def_index));
const lookups:number[]=[],errors:number[]=[];
class Context implements TyCtxt {
 resolutions(){return {delegation_infos:{keys(){return ids;}}};}
 hir_opt_delegation_info(id:Id){
  const n=id.local_def_index;
  if(n===7)return null;
  if(n===8)return {group_id:null};
  return {group_id:[n===0||n===2?1:n===1||n===3?2:n===4||n===6?3:4,Boolean(n!==2&&n!==4)] as const};
 }
 def_span(id:Id){lookups.push(id.local_def_index);return {lo:id.local_def_index,hi:9};}
 dcx(){return {emit_err(value:{span:Span;message:string}){
   if(value.message!=="unused target expression is specified for glob or list delegation")throw Error("diagnostic");
   errors.push(value.span.lo);
 }};}
};
check(new Context());
console.log(lookups.join(","),errors.join(","));
`;
test("grouped diagnostics keep the first span and skip absent groups",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"aggregate-"));
  try{
    const compiler=resolve(import.meta.dir,"../compiler"),file=join(compiler,"rustc_passes/src/delegation.rs");
    const source=await Bun.file(file).text();
    let previous="";
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=translationIndex(compiler,out,hostCfg(arch));
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(translate(source.replaceAll("delegations_by_group_id","per_group").replace("(true, tcx.","(false, tcx."),target,r))
        .toContain("flag: false");
      expect(translate(source.replace("&= unused","|= unused"),target,r)).toContain(".flag ||=");
      for(const altered of [source.replace("tcx.def_span","tcx.unknown_query"),source.replace("info.group_id","info.other"),
        source.replace("or_insert_with","or_insert"),source.replace("&= unused","+= unused")])
        expect(()=>translate(altered,target,r)).toThrow();
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      for(const path of [target,target.replace(/\.ts$/,".imports.ts")])
        expect(auditProbe(dir,path,cfg).causes).toBe(0);
      const {probe,log,causes}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("0,1,4,5 1,5\n");
      }
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
},150000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {oncePredicate} from "../src/verify-inputs";
import {deriveRegistration} from "./derivation";
import {buildProbe} from "./native-audit";

test("verification and cached process environment must match the active callback declarations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-verify-"));
  try{
    const root=resolve(import.meta.dir,".."),src=join(root,"compiler"),name="rustc_middle/src/verify_ich";
    const file=join(src,name+".rs"),rs=readFileSync(file,"utf8"),targets=sourceOptions(["--compiler-targets"]).targets;
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(src,join(dir,arch),hostCfg(arch),await deriveRegistration(dir),"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=()=>index.resolver(file,target,()=>undefined,true);
      const run=(text:string)=>translate(text,target,resolver());
      const ts=run(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      const ctx=resolver().recordIndex!(),part=oncePredicate(ctx,ctx.scope.find(["was_invoked_from_cargo"])!);
      expect(similarity(part.rust,part.ts)).toBeGreaterThanOrEqual(.6);
      const changed=run(rs.replaceAll("incremental_verify_ich","核對").replaceAll("prev_index","序號")
        .replaceAll("format_value","格式").replaceAll("INSIDE_VERIFY_PANIC","巢狀").replace("clean your build cache","清除資料📚"));
      expect(changed).toContain("核對_failed(tcx, 序號, () => 格式(result))");
      expect(changed).toContain("巢狀.replace(true)");
      expect(changed).toContain("清除資料📚");
      for(const [a,b] of [
        ["new_hash !=","new_hash =="],["map_or","map"],["Cell::new(false)","Cell::new(true)"],
        ["Reentrant","Unknown"],["&mut StableHashState","&StableHashState"],
        ["{dep_node:?}: {}","{dep_node}: {}"],["prev_node_of","get"],["LOCAL_CRATE","UNKNOWN"],
        ["dep_graph_data, result, hash_result","dep_graph_data, hash_result"],
      ]){
        expect(rs).toContain(a);
        expect(()=>run(rs.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("verify QueryVTable results, green nodes, and recursive failures under JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-verify-aot-"));
  try{
    const entry=join(import.meta.dir,"verify-callbacks-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]])for(const cargo of [false,true]){
      const env={...process.env};
      if(cargo)env.CARGO_CRATE_NAME="";
      else delete env.CARGO_CRATE_NAME;
      const run=Bun.spawnSync(cmd,{cwd:dir,env});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      const advice=cargo?"run `cargo clean -p 範例` or `cargo clean`":"clean your build cache";
      expect(run.stdout.toString().trim()).toBe(advice+"\n4 1 3 2 🍊");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

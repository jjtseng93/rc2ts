import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {mutableVisitorPass} from "../src/mut-walk";
import {hostCfg,rustTokens} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const file=join(compiler,"rustc_mir_transform/src/erase_deref_temps.rs");
const source=readFileSync(file,"utf8");

test("paired mutable visitor expansion resolves both callbacks, variants and policy",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-walk-"));
  try{
    const options=sourceOptions(["--compiler-targets"]);
    options.crateSources=await passSources(dir);
    for(const arch of ["arm64","x64"]){
      const index=translationIndex(compiler,join(root,"output"),hostCfg(arch),options);
      const target=index.target(file);
      const r=index.resolver(file,target,dep=>{
        const path=index.target(dep);
        if(existsSync(path))return readFileSync(path,"utf8");
      },true);
      const ts=translate(source,target,r);
      expect(readFileSync(target,"utf8")).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      expect(ts).toContain("We do *NOT* want a retag here!");
      const emit=(s:string)=>mutableVisitorPass(rustTokens(s,true),r.recordIndex!);
      const variant=emit(source.replaceAll("EraseDerefTemps","RewriteLoans")
        .replaceAll("rvalue","expr").replace("visit_expr","visit_rvalue").replaceAll("place","src_place"));
      expect(variant).toContain("class RewriteLoansVisitor");
      expect(variant).toContain("m.Operand.Copy(src_place)");
      expect(emit(source.replace("WithRetag::No","WithRetag::Yes"))).toContain("m.WithRetag.Yes");
      const tokens=r.recordIndex!().scope.find(["MutVisitor"])!.owner.source().tokens;
      for(const name of ["super_body_preserves_cfg","as_mut_preserves_cfg","visit_projection_elem"]){
        const i=tokens.indexOf(name);
        expect(i).toBeGreaterThan(0);
        tokens[i]="unknown_mutation";
        try{expect(()=>emit(source)).toThrow(SyntaxError);}
        finally{tokens[i]=name;}
      }
      expect(emit(source)).toBe(ts);
      for(const [from,to] of [
        ["visit_body_preserves_cfg","visit_body"],
        ["visit_local_decl","visit_statement"],["WithRetag::No","WithRetag::Invalid"],
        ["LocalInfo::Boring","LocalInfo::User"],["is_deref_temp","is_user_variable"],
        ["Operand::Copy","Operand::Missing"],["Rvalue::Use","Rvalue::Cast"],
        ["CopyForDeref","InvalidVariant"],["self.tcx","self.bad"]
      ]){
        const changed=source.replaceAll(from,to);
        expect(changed).not.toBe(source);
        expect(()=>{if(!emit(changed))throw SyntaxError("unrecognized pass");}).toThrow(SyntaxError);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("typed replacements keep aliases and preserve the CFG in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-walk-"));
  try{
    for(const id of ["rustc_mir_transform/src/erase_deref_temps","rustc_middle/src/mir/mod.units.LocalInfo",
      "rustc_middle/src/mir/visit.mut","rustc_middle/src/mir/mod.mut"]){
      const {log,causes}=auditProbe(dir,join(root,"output",id+".ts"));
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"mut-walk-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("3 blocks, 2 copies, 1 temporary, CFG preserved");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

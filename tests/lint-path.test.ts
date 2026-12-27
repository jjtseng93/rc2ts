import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {rustTokens,hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {lintPass} from "../src/lint-pass";
import {buildProbe,auditProbe} from "./native-audit";

const caller=`
import {UnqualifiedLocalImports,UNQUALIFIED_LOCAL_IMPORTS} from "./rustc_lint/src/unqualified_local_imports";
import type {hir,LateContext} from "./rustc_lint/src/@unqualified_local_imports";
const pass=new UnqualifiedLocalImports();
const span={shrink_to_lo(){return this;}},owner_id={to_def_id(){return {index:4};}};
const def_id={local_def_index:7},owner={def_id},id={owner};
const hir_id=()=>id;
let trace="";
class DefId {
  constructor(readonly label:string,readonly local:boolean){}
  is_local(){trace+=this.label;return this.local;}
}
for(const name of ["other","foreign","missing","empty","self","super","crate","fn","🦀","模块"]){
  trace="";
  const type_ns=name==="missing"?null:{tag:name==="other"?"Local" as const:"Def" as const,v0:0,v1:new DefId("t",name!=="foreign"&&name!=="模块")};
  const value_ns={tag:"Def" as const,v0:0,v1:new DefId("v",name==="模块")};
  const segments=name==="empty"?[]:[{ident:{name,span}}];
  const item:hir.Item={span,owner_id,hir_id,kind:{Use:{prefix:{segments,res:{type_ns,value_ns,macro_ns:null}}}}};
  const cx:LateContext={
    tcx:{
      hir_get_parent_item(arg){if(arg!==id)throw Error("item");trace+="p";return owner;},
      hir_node_by_def_id(arg){if(arg!==def_id)throw Error("parent");return {fn_kind(){trace+="f";return name==="fn"?0:null;}};}
    },
    emit_span_lint(l,s,msg){
      if(l!==UNQUALIFIED_LOCAL_IMPORTS||l.feature_gate!=="unqualified_local_imports"||s!==span||msg!==l.desc)throw Error("diagnostic");
      trace+="!";
    }
  };
  pass.check_item(cx,{span,owner_id,hir_id,kind:{tag:"Fn"}});
  pass.check_item(cx,item);
  console.log(name,trace);
}
`;

test("guarded resolution matches preserve namespace order, nullable variants and UTF-8 path segments",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/unqualified_local_imports.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-path-")),out=join(dir,"out");
  try{
    let prev:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(prev)expect(ts).toBe(prev);
      prev=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json");
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      expect(auditProbe(dir,target.replace(/\.ts$/,".imports.ts"),cfg).causes).toBe(0);
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      const expected=["other v","foreign tv","missing v","empty t","self t","super t","crate t","fn tpf","🦀 tpf!","模块 tvpf!"];
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(expected.join("\n")+"\n");
      }
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat");
      const changed=render(source.replaceAll("first_seg","segment")
        .replace("path.res.type_ns","path.res.macro_ns"));
      expect(changed).toContain("matchesSome(path.res.macro_ns, hir.def.Res.Def)");
      expect(changed).toContain("matchesTag(segment.ident.name, kw.SelfLower, kw.Super, kw.Crate)");
      for(const [before,after] of [
        ["prefix: path","kind: path"],["hir::UseTree","hir::Path"],["path.res.type_ns","path.res.wrong_ns"],
        ["hir::def::Res::Def","hir::def::Res::Local"],["Some(hir::def","None(hir::def"],["def_id.is_local()","other.is_local()"],
        ["def_id.is_local()","def_id.not_local()"],["first()","last()"],["kw::Super","kw::NotAKeyword"],
        ["hir_get_parent_item(item.hir_id())","hir_get_parent_item(item.owner_id)"],
        ["hir_node_by_def_id(encl_item_id.def_id)","hir_node_by_def_id(encl_item_id)"],
        ["fn_kind().is_some()","fn_kind().is_none()"],["first_seg.ident.span","first_seg.ident.name"],
        ["diagnostics::UnqualifiedLocalImportsDiag","diagnostics::NoDiag"],
      ]){
        expect(source).toContain(before);
        expect(render(source.replace(before,after)),after).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,relative} from "node:path";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {flowTrait,unitImpl} from "../src/flow-traits";
import {visitorLoop} from "../src/filter-visitors";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler");
const read=(file:string)=>readFileSync(file,"utf8");
const files=["remove_place_mention","remove_storage_markers"].map(s=>join(root,"rustc_mir_transform/src",s+".rs"));

// Resolve a real macro_export through a tiny local crate. The production
// audit uses the pinned registry sources. Unit tests don't access a cache.
async function fixture(dir:string,level="TRACE"){
  const dep=join(dir,"tracing-0.1.0"),hash=join(dir,"hash"),attr=join(dir,"tracing-attributes");
  await Bun.write(join(attr,"Cargo.toml"),'[package]\nname="tracing-attributes"\nversion="0.1.0"\nedition="2021"\n[lib]\nproc-macro=true\n');
  await Bun.write(join(attr,"src/lib.rs"),'#[proc_macro_attribute] pub fn instrument(_opts: TokenStream, item: TokenStream) -> TokenStream { item }');
  await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n[dependencies]\ntracing-attributes="0.1"\n');
  await Bun.write(join(dep,"src/lib.rs"),'mod macros; pub use tracing_attributes::instrument;');
  await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export]
macro_rules! trace {
  ($k:ident = %$v:ident, $($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::${level}, { $k = %$v, $($t)* }) };
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::${level}, $($t)*) };
}`);
  await Bun.write(join(hash,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
  await Bun.write(join(hash,"src/lib.rs"),"pub type FxHashMap<K,V> = std::collections::HashMap<K,V,FxBuildHasher>; pub struct FxBuildHasher;");
  const out=join(dir,"out"),index=moduleIndex(root,out,undefined,undefined,undefined,[dep,hash,attr]);
  function caller(file:string){
    const entry=index.target(file),resolver=index.resolver(file,entry,()=>undefined,true);
    const ctx=resolver.recordIndex!(),impl=unitImpl(ctx.scope,ctx.scope.source().implementations[0]);
    const run=(rs=read(file))=>translate(rs,entry,resolver);
    return {entry,ctx,impl,run};
  }
  return {out,index,caller};
}

test("shared visitor projections are independent of the first consumer",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-visitor-"));
  try{
    for(const order of [files,files.slice().reverse()]){
      const {out,index,caller}=await fixture(join(dir,order[0]===files[0]?"a":"b"));
      const outputs=new Map<string,string>();
      for(const file of order){
        const {run,ctx,impl,entry}=caller(file);
        const model=flowTrait(ctx,impl,visitorLoop);
        for(const p of model.portions)expect(similarity(p.source,p.ts),p.scope.id).toBeGreaterThanOrEqual(.6);
        const ts=run();
        expect(similarity(read(file),ts)).toBeGreaterThanOrEqual(.6);
        expect(ts).toContain("import * as mir");
        expect(ts).toContain("data.retain_statements(statement => match(statement.kind,");
        expect(read(join(import.meta.dir,"../output",relative(out,entry)))).toEndWith(ts);
        outputs.set(file,ts);
      }
      await index.writePaths(outputs);
      for(const name of ["index.ts","@pass_manager.d.ts"]){
        const relativeName=join("rustc_mir_transform/src",name);
        expect(read(join(out,relativeName))).toEqual(read(join(import.meta.dir,"../output",relativeName)));
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("visitor names and fields come from Rust and an invalid pattern or macro stops translation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-visitor-"));
  try{
    const {caller}=await fixture(dir);
    const {run}=caller(files[0]),rs=read(files[0]);
    const renamed=run(rs.replaceAll("RemovePlaceMention","StripTemporary").replace(/\bstatement\b/g,"row")
      .replace("PlaceMention(..)","StorageLive(..)").replace("Running","🦀"));
    expect(renamed).toContain('readonly type_name = "StripTemporary"');
    expect(renamed).toContain('trace("🦀 StripTemporary on {:?}")?.(body.source)');
    expect(renamed).toContain("match(row.kind,");
    expect(renamed).toContain("mir.StatementKind.StorageLive");
    for(const [from,to] of [
      ["mir_preserve_ub","mir_enable_passes"],["mir_preserve_ub","nonexistent"],
      ["&mut Body","&Body"],["body.source","body.nonexistent"],["StatementKind::Nop","StatementKind::Nop(..)"],
      ["PlaceMention(..)","PlaceMention"],["PlaceMention(..)","StorageLive(x)"],
      ["StatementKind::PlaceMention(..)","StatementKind::Nop"],["=> false","=> false || true"],
      ["_ => true","_ if flag => true"],["=> true","=> 1"],["ctx: &crate::PassCtx","ctx: crate::PassCtx"],
      ["body.basic_blocks","body.blocks"],["data.retain_statements","data.drop_statements"],
      ["body.source);","body.source); trace!(\"extra\");"],
    ]){
      expect(rs).toContain(from);
      expect(()=>run(rs.replace(from,to)),to).toThrow();
    }
    const storage=caller(files[1]);
    expect(()=>storage.run(read(files[1]).replace("emit_lifetime_markers","nonexistent"))).toThrow();
    const rebound=await fixture(join(dir,"wrong"),"WARN");
    expect(()=>rebound.caller(files[0]).run()).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("MIR visitor policy, overrides, tracing, statement retention and CFG identity in JIT and native code",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-passes-"));
  try{
    const entry=join(import.meta.dir,"records-passes-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const expected=["RemovePlaceMention mir_pass_remove_place_mention RemoveStorageMarkers mir_pass_remove_storage_markers true"];
    for(const attrs of [false,true])for(let n=0;n<=3;n++)for(const bound of [undefined,1,2,2]){
      const level=attrs&&bound!==undefined?Math.min(n,bound):n;
      expected.push([level,attrs&&bound===undefined?2:1,+attrs,level>0,Number(level>0)].join(" "));
    }
    expected.push("true true","false false","{} as requested by flag RemovePlaceMention Running",
      "{} as requested by flag RemoveStorageMarkers Not running","true false","Running RemovePlaceMention on {:?} - source",
      "ConstEvalCounter:012","StorageLive:34","StorageDead:5","end:67","Running RemoveStorageMarkers on {:?} - source",
      "ConstEvalCounter:012","end:34567","true");
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(expected.join("\n")+"\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("the unit policy skips both the flag override and its lookup",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-required-"));
  try{
    const {out,index,caller}=await fixture(dir);
    const file=files[1],{entry,run}=caller(file);
    const rust=read(file).replace(/PassPolicy::optional\(.*\)/,"PassPolicy::Required");
    expect(()=>run(rust.replace("::Required","::Missing"))).toThrow();
    expect(()=>run(rust.replace("::Required","::Required()"))).toThrow();
    const ts=run(rust);
    expect(similarity(rust,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("return PassPolicy.Required;");
    await Bun.write(entry,ts);
    await index.writePaths(new Map([[file,ts]]));
    const script=join(out,"probe.ts");
    await Bun.write(script,`import {PassCtx,PassPolicy,specialize} from "./rustc_mir_transform/src";
import {RemoveStorageMarkers} from "./rustc_mir_transform/src/remove_storage_markers";
import type {TyCtxt} from "./rustc_mir_transform/src/@pass_manager";
import type {DefId} from "./rustc_span/src/def_id.types";
const tcx={
  sess:{mir_opt_level(){return 0;},get opts(){throw Error("queried flags for a mandatory pass");}},
  def_kind(){return {has_codegen_attrs(){return false;}};}
} as unknown as TyCtxt<unknown>;
const ctx=PassCtx.for_body(tcx,{} as DefId),pass=new RemoveStorageMarkers<unknown>();
const run=specialize(RemoveStorageMarkers);
console.log(pass.policy(ctx)===PassPolicy.Required,run(pass,ctx));
`);
    const {probe,causes,log}=buildProbe(dir,script,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,script],[probe]]){
      const result=Bun.spawnSync(cmd);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("true true\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("guarded pass options and membership filters resolve their actual providers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-guarded-pass-"));
  try{
    const {out,index}=await fixture(dir);
    const file=join(root,"rustc_mir_transform/src/strip_debuginfo.rs");
    const collector=join(root,"rustc_mir_dataflow/src/debuginfo.rs");
    const outputs=new Map<string,string>();
    function render(src:string,rs=read(src)){
      const entry=index.target(src);
      return translate(rs,entry,index.resolver(src,entry,p=>outputs.get(p),true));
    }
    expect(()=>render(file)).toThrow();
    // The collector is compiled here rather than mocked. No other
    // consumer should be needed to establish the shared projection.
    for(const src of [collector,file,...files]){
      const ts=render(src);
      expect(similarity(read(src),ts)).toBeGreaterThanOrEqual(.6);
      expect(read(join(import.meta.dir,"../output",relative(out,index.target(src))))).toEndWith(ts);
      outputs.set(src,ts);
      await Bun.write(index.target(src),ts);
    }
    const rs=read(file);
    for(const [before,after] of [
      ["!= MirStripDebugInfo::None","!= MirStripDebugInfo::Missing"],
      ["match tcx.sess.opts","match tcx.opts"],
      ["if let TerminatorKind::Return","if let TerminatorKind::Missing"],
      ["basic_blocks[START_BLOCK]","basic_blocks[RETURN_PLACE]"],
      ["terminator.kind","terminator.missing"],
      ["LocalsInTinyFunctions => return,","AllLocals => return,"],
      ["vdi.value","vdi.missing"],
      ["place.local.as_usize()","place.local"],
      ["body.arg_count","body.local_decls"],
      ["place.local != RETURN_PLACE","place.local != START_BLOCK"],
      ["VarDebugInfoContents::Place","VarDebugInfoContents::Const"],
      ["debuginfo_locals(body)","another(body)"],
      ["as_mut_preserves_cfg()","as_mut()"],
      ["statements.iter_mut()","statements.iter()"],
      ["stmt.debuginfos","data.statements"],
      ["retain_locals(&debuginfo_locals)","retain_locals(&body)"],
      ["retain_locals(&debuginfo_locals)","clear(&debuginfo_locals)"],
      ["drop_invalid_debuginfos(body);","missing(body);"],
      ["rustc_session::config::MirStripDebugInfo","rustc_middle::mir::MirStripDebugInfo"],
    ]){
      expect(rs).toContain(before);
      expect(()=>render(file,rs.replace(before,after)),after).toThrow();
    }
    // Reorder actual operations, change both comparison operators, and
    // distribute the two loops across independent helper functions.
    const alt=rs
      .replace("TerminatorKind::Return","TerminatorKind::Unreachable")
      .replace("<= body.arg_count && place.local !=",">= body.arg_count || place.local ==")
      .replace("drop_invalid_debuginfos(body);","filter_tail(body);\n        drop_invalid_debuginfos(body);")
      .replace("        data.after_last_stmt_debuginfos.retain_locals(&debuginfo_locals);","")
      .replace("let debuginfo_locals =","let selected =")
      .replace("retain_locals(&debuginfo_locals)","retain_locals(&selected)")+`
pub(super) fn filter_tail(body: &mut Body<'_>) {
    let retained = debuginfo_locals(body);
    for block in body.basic_blocks.as_mut_preserves_cfg() {
        block.after_last_stmt_debuginfos.retain_locals(&retained);
    }
}`;
    const extra=render(file,alt);
    expect(similarity(alt,extra)).toBeGreaterThanOrEqual(.6);
    expect(extra).toContain("=== TerminatorKind.Unreachable");
    expect(extra).toContain(">= body.arg_count ||");
    expect(extra).toContain("=== mir.RETURN_PLACE");
    expect(extra).toContain("stmt.debuginfos.retain_locals(selected);");
    expect(extra).toContain("block.after_last_stmt_debuginfos.retain_locals(retained);");
    expect(extra.indexOf("filter_tail(body);")).toBeLessThan(extra.indexOf("drop_invalid_debuginfos(body);"));
    outputs.set(file,extra);
    await Bun.write(index.target(file),extra);
    await index.writePaths(outputs);
    const script=join(out,"guarded.ts");
    const probe=read(join(import.meta.dir,"visitor-select-aot.ts"))
      .replaceAll("../output/","./").replaceAll("../src/","@rc2ts/");
    await Bun.write(script,probe);
    comparePasses(dir,script,true,join(out,"tsconfig.json"));
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

function comparePasses(dir:string,script:string,alternate=false,conf?:string){
  const {probe,causes,log}=buildProbe(dir,script,conf);
  expect(causes,log).toBe(0);
  const expected:string[]=[];
  for(const mode of [0,1,2])for(const tag of ["Return","Unreachable"]){
    const strip=mode===2||mode===1&&tag===(alternate?"Unreachable":"Return");
    const fields=["變數🙂0","變數🙂1","變數🙂2","變數🙂3","變數🙂32","變數🙂65","常數","y","z"];
    const values=!strip?fields:alternate?[fields[0],...fields.slice(2,6)]:fields.slice(1,3);
    // The local of an index projection is retained even when there is no
    // remaining VarDebugInfo with that local as its base.
    const locals=!strip?"0,1,2,3,32,65,":alternate?"0,2,3,32,65,":"1,2,32,";
    expected.push([mode,tag,mode!==0,true].join(" "),values.join(""),"2,"+locals+(strip&&alternate?"":"R"),locals);
  }
  expected.push("12");
  for(const cmd of [[process.execPath,...(conf?["--tsconfig-override="+conf]:[]),script],[probe]]){
    const run=Bun.spawnSync(cmd,{cwd:dir});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(expected.join("\n")+"\n");
  }
}

test("three passes share CFG storage, debug data, option guards and projection visits in JIT and AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-pass-graph-"));
  try{comparePasses(dir,join(import.meta.dir,"visitor-select-aot.ts"));}
  finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("indexed passes resolve inline successor aliases and require a translated analysis",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-index-pass-"));
  try{
    const {out,index}=await fixture(dir);
    const file=join(root,"rustc_mir_transform/src/ctfe_limit.rs"),source=read(file);
    const dep=join(root,"rustc_data_structures/src/graph/dominators/mod.rs");
    const target=index.target(file);
    const output=(f:string)=>read(join(import.meta.dir,"../output",relative(out,index.target(f))));
    const render=(rs:string,linked=true)=>translate(rs,target,
      index.resolver(file,target,p=>linked&&p===dep?output(dep):undefined,true));
    expect(()=>render(source,false)).toThrow();
    const ts=render(source);
    expect(output(file)).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain(".iter_enumerated().filter_map(([node, node_data])");
    expect(ts).toContain("node_data.terminator.successors().any(succ => doms.dominates(succ, node))");
    expect(ts).toContain("index >= basic_blocks.length");
    const renamed=render(source.replaceAll("CtfeLimit","InsertCounter").replaceAll("has_back_edge","needs_counter")
      .replaceAll("node_data","entry").replaceAll("doms","analysis").replaceAll("index","ordinal"));
    expect(renamed).toContain("needs_counter(analysis, node, entry)");
    expect(renamed).toContain("analysis.dominates(succ, node)");
    expect(renamed).toContain("basic_blocks[ordinal >>> 0]");
    for(const [before,after] of [
      ["skip(self, _tcx, body)","skip(self, body, _tcx_typo)"],
      [".dominators()",".predecessors()"],[".iter_enumerated()",".iter_enumerated_mut()"],
      ["|(node, node_data)|","|(node, node)|"],["Some(node)","Some(node_data)"],
      ["TerminatorKind::Call { .. }","TerminatorKind::Missing { .. }"],
      ["StatementKind::ConstEvalCounter","StatementKind::StorageLive"],
      ["Statement::new(source_info","Statement::new(bbdata"],
      ["&mut basic_blocks[index]","&mut basic_blocks[indices]"],
      ["bbdata.terminator.source_info","bbdata.terminator.unknown"],
      ["successors().any","successors().all"],["dominates(succ, node)","dominates(succ, node_data)"],
      ["&Dominators<BasicBlock>","&Dominators<usize>"],
    ]){
      expect(source).toContain(before);
      expect(()=>render(source.replace(before,after)),after).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

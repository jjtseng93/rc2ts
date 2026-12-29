import {deriveRegistration} from "./derivation";
import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,relative} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe,auditProbe} from "./native-audit";

const caller=`
import {TailExprDropOrder} from "./rustc_borrowck/src/session_diagnostics";
import {Diag,DiagCtxtHandle,Level,Span} from "./rustc_borrowck/src/session_diagnostics.imports";
import {Location} from "@rc2ts/host";
import {captureDebug} from "@rc2ts/linked";
const a={} as Span,b={} as Span,level={} as Level,dcx={} as DiagCtxtHandle;
const debug:{pattern:string,args:unknown[]}[]=[];
captureDebug(debug);
const d=new TailExprDropOrder(a,(d:Diag<unknown>)=>{d.span_label(b,"第二個🍓");});
const result=d.into_diag(dcx,level,Location.caller("錯誤🦀.rs",2,17));
const data=result.diag!;
if(result.dcx!==dcx||data.level!==level)throw Error("diagnostic context");
if(data.emitted_at.file!=="錯誤🦀.rs"||data.emitted_at.line!==2||data.emitted_at.col!==17)throw Error("source location");
if(data.messages[0][0]!=="relative drop order changing in Rust 2024")throw Error("primary message");
const labels=data.span.span_labels;
if(data.span.primary_spans.length||labels.length!==2||labels[0][0]!==a||labels[1][0]!==b||
  labels[1][1]!=="第二個🍓"||labels[0][1]!=="this temporary value will be dropped at the end of the block")throw Error("label order");
if(debug[0]?.pattern!=="Created new diagnostic")throw Error("creation event");
`;
test("owned and callback diagnostics keep labels, spans, tracking and body order on both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"diagnostic-tests-"));
  try{
    // A local macro fixture keeps this test independent of Cargo's cache.
    // Only the checked module_path!() DEBUG expansion is supported.
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_borrowck/src/session_diagnostics.rs"),source=readFileSync(file,"utf8");
    let previous="";
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,await deriveRegistration(dir),"../rust/library",[dep],undefined,undefined,undefined,targets);
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(ts).toContain("TypeNoCopyValue<$a, $tcx>");
      expect(ts).toContain("callback(diag);");
      expect(translate(source.replaceAll("TailExprDropOrder","OrderDiagnostic").replaceAll("callback","action"),target,r))
        .toContain("action(diag);");
      for(const [before,after] of [
        ["callback(&mut diag);","callback(&mut diag); callback(&mut diag);"],
        ["callback(&mut diag);","callback(&mut other);"],
        ["callback(&mut diag);",""],
        ["into_diag(self,","into_diag(&self,"],
        ["'a, 'tcx> {","'a, 'a> {"],
      ]){
        const altered=source.replace(before,after);
        expect(altered).not.toBe(source);
        expect(()=>translate(altered,target,r)).toThrow();
      }
      const owned=join(root,"rustc_passes/src/diagnostics.rs"),input=readFileSync(owned,"utf8");
      const dest=index.target(owned),resolver=index.resolver(owned,dest,()=>undefined,true);
      const code=translate(input,dest,resolver);
      expect(similarity(input,code)).toBeGreaterThanOrEqual(.60);
      // A standalone scope has no generated providers. Keep its declaration-only
      // fallback in the executable fixture below, and check the tree separately.
      const binding='{ MainDefinition } from "rustc_middle::middle::resolve::MainDefinition";';
      expect(code).toContain("import type "+binding);
      const linkedRoot=join(dir,arch+"-linked"),generated=join(import.meta.dir,"../output");
      const linked=moduleIndex(root,linkedRoot,cfg,await deriveRegistration(dir),"../rust/library",[dep],undefined,undefined,undefined,targets);
      const artifact=(p:string)=>join(generated,relative(linkedRoot,linked.target(p)));
      const linkedDest=linked.target(owned);
      const connected=translate(input,linkedDest,linked.resolver(owned,linkedDest,p=>{
        const path=artifact(p);
        if(p!==owned&&existsSync(path))return readFileSync(path,"utf8");
      },true));
      expect(connected).toContain("import "+binding);
      expect(similarity(input,connected)).toBeGreaterThanOrEqual(.60);
      expect("// Generated by rc2ts.\n"+connected).toBe(readFileSync(artifact(owned),"utf8"));
      expect(code).toContain("for (const span of this.non_main_fns)");
      expect(translate(input.replaceAll("NoMainErr","MissingEntry").replaceAll("non_main_fns","others"),dest,resolver))
        .toContain("for (const span of this.others)");
      for(const [before,after] of [
        ["diag.code(E0601);","diag.code(E9999);"],
        ["diag.help(","diag.unresolved("],
        ["self.sp.shrink_to_hi()","self.sp.other()"],
        ['diag.arg("filename", self.filename);','diag.arg("other", self.filename);'],
        ["main_def.opt_fn_def_id().is_none()","main_def.opt_fn_def_id().is_some()"],
        ["for &span in &self.non_main_fns","for &span in &self.has_filename"],
      ]){
        const altered=input.replace(before,after);
        expect(altered).not.toBe(input);
        expect(()=>translate(altered,dest,resolver)).toThrow();
      }
      await Bun.write(target,ts);
      await Bun.write(dest,code);
      await index.writePaths(new Map([[file,ts],[owned,code]]));
      const cfgPath=join(out,"tsconfig.json");
      for(const path of [dest,dest.replace(/\.ts$/,".imports.ts"),target,target.replace(/\.ts$/,".imports.ts"),join(out,"rustc_errors/src/diagnostic.state.ts"),
        join(out,"rustc_errors/src/diagnostic.state_api.ts"),join(out,"rustc_error_messages/src/lib.labels.ts")]){
        const {causes,log}=auditProbe(dir,path,cfgPath);
        expect(causes,log).toBe(0);
      }
      const builder=readFileSync(join(import.meta.dir,"diagnostic-builder-aot.ts"),"utf8")
        .replaceAll("../output/","./").replace("../src/host-api","@rc2ts/host");
      for(const script of [caller,builder]){
        const entry=join(out,"caller.ts");await Bun.write(entry,script);
        const {probe,log,causes}=buildProbe(dir,entry,cfgPath);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,"--tsconfig-override="+cfgPath,entry],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:dir});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},150000);

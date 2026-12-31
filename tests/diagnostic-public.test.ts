import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join,relative,resolve} from "node:path";
import {publicDiagnostics} from "../src/diagnostic-reports";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";

const root=realpathSync(resolve(import.meta.dir,"../compiler")),original=join(dirname(root),"output");
const options=sourceOptions(["--compiler-targets"]),q=JSON.stringify;
const paths=async(out:string)=>(await Bun.file(join(out,"tsconfig.json")).json())
  .compilerOptions.paths as Record<string,string[]>;

test("plain public Diagnostic fields share checked derive calls and preserve span identity",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-public-diagnostic-"));
  try{
    const sys=join(dir,"library"),dep=join(dir,"tracing-0.1.0");
    for(const name of ["core","std"])await Bun.write(join(sys,name,"Cargo.toml"),
      '[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2021"\n'+
      (name==="std"?'[dependencies]\ncore={path="../core"}\n':""));
    await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::{fmt,io};");
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod fmt; pub mod io;");
    await Bun.write(join(sys,"core/src/fmt.rs"),"pub trait Debug { fn fmt(&self,f:&mut Formatter<'_>)->Result; }");
    await Bun.write(join(sys,"core/src/io.rs"),"mod error; pub use error::Error;");
    await Bun.write(join(sys,"core/src/io/error.rs"),"pub struct Error;");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`#[macro_export] macro_rules! debug {
      ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
    }`);
    const previous=await paths(original);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),providers=new Map<string,string>(),entries:string[]=[],imports:string[]=[];
      const index=moduleIndex(root,out,hostCfg(arch,"linux"),await deriveRegistration(dir),sys,[dep],undefined,undefined,undefined,options.targets);
      for(const [name,local,count] of [["rustc_codegen_gcc","gcc",5],["rustc_infer","infer",1],["rustc_mir_dataflow","flow",6]] as const){
        const file=join(root,name,"src/diagnostics.rs"),src=readFileSync(file,"utf8");
        const target=index.target(file),base=target.slice(0,-3),api=base+".rt.ts",derive=base+".derive.ts";
        const r=index.resolver(file,target,dep=>{
          const path=join(original,relative(out,index.target(dep)));
          if(!existsSync(path))return;
          const code=readFileSync(path,"utf8");
          providers.set(dep,code);
          return code;
        },true);
        const ts=translate(src,target,r);
        expect(similarity(src,ts)).toBeGreaterThanOrEqual(.60);
        expect(ts).toContain('import { Span } from "rustc_span::Span";');
        await Bun.write(target,ts);
        providers.set(file,ts);entries.push(target,api,derive);
        imports.push("import * as "+local+" from "+q(base+".derive")+";");
        imports.push("import * as "+local+"Records from "+q(base)+";");
        if(local==="gcc"){
          imports.push("import * as api from "+q(base+".rt")+";");
          const emit=(text:string)=>publicDiagnostics(rustTokens(text,true),r);
          for(const [before,after] of [
            ["{$gcc_err}","{$undefined}"],["&'a str","&'missing str"],
            ["pub span: Span","span: Span"],["pub span: Span","pub span: String"],
            ["#[primary_span]","#[primary_span] #[primary_span]"],
            ["pub err: std::io::Error","pub err: std::io::Result"],
            ["use rustc_span::Span;",""],["use rustc_span::Span;","use rustc_span::Span; use rustc_span::Span;"]
          ]){
            expect(src).toContain(before);
            expect(()=>emit(src.replace(before,after))).toThrow();
          }
        }
        expect(ts.match(/export (?:abstract )?class /g)?.length).toBe(count);
      }
      await index.writePaths(providers);
      const global:Record<string,string[]>={};
      for(const [k,v] of Object.entries(previous))global[k]=v.map(path=>resolve(original,path));
      for(const [k,v] of Object.entries(await paths(out)))global[k]=v.map((path,i)=>{
        const local=resolve(out,path);
        return existsSync(local)?local:resolve(original,previous[k]?.[i]??path);
      });
      const config=join(dir,"tsconfig.json"),main=join(dir,"main.ts");
      await Bun.write(config,JSON.stringify({compilerOptions:{paths:global,target:"ESNext",module:"Preserve",moduleResolution:"Bundler"}}));
      await Bun.write(main,[...imports,program].join("\n"));
      const checked=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",...entries,main],{cwd:dir});
      expect(checked.exitCode,checked.stdout.toString()+checked.stderr.toString()).toBe(0);
      for(const entry of entries){
        const audit=auditProbe(dir,entry,config);
        expect(audit.causes,audit.log).toBe(0);
      }
      const {probe,causes,log}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+config,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("ok\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

const program=`
import {Location,MessageError} from "@rc2ts/host";
import type {Span} from "rustc_span::Span";
const dcx={} as api.DiagCtxtHandle<"diag">,level={} as api.Level;
const at=Location.caller("example.rs",7,11);
const span={} as Span,opaque_type={} as Span,hidden_type={} as Span;
function check(x:boolean,name:string){if(!x)throw Error(name);}
const assembly:gccRecords.UnwindingInlineAsm={span};
const a=gcc.UnwindingInlineAsm_into_diag(assembly,dcx,level,at).diag!;
check(a.span.primary_spans[0]===span&&a.level===level,"primary location");
check(a.emitted_at.file==="example.rs"&&a.emitted_at.line===7&&a.emitted_at.col===11,"track caller");
const b=gcc.CopyBitcode_into_diag({err:new MessageError("資料錯誤 🚧")},dcx,level,at).diag!;
const message=b.messages[0][0];
check(typeof message!=="string"&&message.inline==="failed to copy bitcode to object file: {$err}","inline message");
check(b.args.get("err")==="資料錯誤 🚧"&&!b.span.primary_spans.length,"display error");
const c=gcc.LtoBitcodeFromRlib_into_diag({gcc_err:"不可讀"},dcx,level,at).diag!;
check(c.args.get("gcc_err")==="不可讀"&&b.args.size===1,"owned string");
const d=gcc.NulBytesInAsm_into_diag({span},dcx,level,at).diag!;
check(d.span.primary_spans[0]===span&&d.span!==a.span,"distinct primary span records");
const symbol:gccRecords.SymbolAlreadyDefined<"name">={span,symbol_name:"λ"};
const e=gcc.SymbolAlreadyDefined_into_diag(symbol,dcx,level,at).diag!;
check(e.args.get("symbol_name")==="λ"&&e.span.primary_spans[0]===span,"borrowed argument");
const opaque:inferRecords.OpaqueHiddenTypeDiag={span,opaque_type,hidden_type};
const o=infer.OpaqueHiddenTypeDiag_into_diag(opaque,dcx,level,at).diag!;
check(o.span.span_labels[0][0]===span&&o.children[0].span.primary_spans[0]===opaque_type&&
      o.children[1].span.primary_spans[0]===hidden_type,"label and notes");
const u=flow.StopAfterDataFlowEndedCompilation_into_diag(new flowRecords.StopAfterDataFlowEndedCompilation(),dcx,level,at).diag!;
check(!u.span.primary_spans.length&&!u.children.length&&!u.args.size,"unit struct");
console.log("ok");
`;

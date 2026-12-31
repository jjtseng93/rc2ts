import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {diagnosticFixture,root} from "./diagnostic-fixture";
import {auditProbe,buildProbe} from "./native-audit";
import {publicDiagnostics} from "../src/diagnostic-reports";
const q=JSON.stringify;

test("plain public Diagnostic fields share checked derive calls and preserve span identity",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-public-diagnostic-"));
  try{
    const fixture=await diagnosticFixture(dir);
    for(const arch of ["arm64","x64"]){
      const {index,resolver,providers,configure}=await fixture(arch);
      const entries:string[]=[],imports:string[]=[];
      for(const [name,local,count] of [["rustc_codegen_gcc","gcc",5],["rustc_infer","infer",1],["rustc_mir_dataflow","flow",6]] as const){
        const file=join(root,name,"src/diagnostics.rs"),src=readFileSync(file,"utf8");
        const target=index.target(file),base=target.slice(0,-3),api=base+".rt.ts",derive=base+".derive.ts";
        const r=resolver(file);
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
      const {config,main}=await configure();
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

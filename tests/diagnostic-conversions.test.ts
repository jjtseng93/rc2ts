import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {implementationItems} from "../src/associated-impl-syntax";
import {diagnosticPayloads,publicDiagnostics} from "../src/diagnostic-reports";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {diagnosticFixture,root} from "./diagnostic-fixture";
import {auditProbe,buildProbe} from "./native-audit";

test("derive converts owned, borrowed, enum, and display arguments through their original Rust bindings",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-derive-display-"));
  try{
    const fixture=await diagnosticFixture(dir);
    for(const arch of ["arm64","x64"]){
      const {index,resolver,providers,configure}=await fixture(arch);
      const entries:string[]=[],imports:string[]=[];
      for(const [path,local,count] of [
        ["rustc_driver_impl/src/diagnostics.rs","driver",19],
        ["rustc_incremental/src/diagnostics.rs","incremental",32],
        ["rustc_hir_analysis/src/diagnostics/precise_captures.rs","captures",8],
      ] as const){
        const file=join(root,path),src=readFileSync(file,"utf8");
        const target=index.target(file),base=target.slice(0,-3),r=resolver(file);
        const ts=translate(src,target,r);
        expect(similarity(src,ts)).toBeGreaterThanOrEqual(.60);
        await Bun.write(target,ts);providers.set(file,ts);
        entries.push(target,base+".derive.ts",base+".rt.ts");
        imports.push("import * as "+local+" from "+JSON.stringify(base+".derive")+";");
        if(local==="driver"){
          const emit=(text:string)=>publicDiagnostics(rustTokens(text,true),r);
          for(const [before,after] of [
            ["Box<dyn Error>","Box<dyn Other>"],
            ["Box<dyn Error>","Box<dynError>"],
            ["use std::error::Error;","use std::io::Error;"],
            ["&'a std::path::Path","&'missing std::path::Path"],
            ["std::path::PathBuf","std::path::Path"],
            ["Option<IcePathErrorEnv>","Option<IcePath>"]
          ]){
            expect(src).toContain(before);
            expect(()=>emit(src.replace(before,after))).toThrow();
          }
        }
        if(local==="incremental"){
          expect(()=>publicDiagnostics(rustTokens(src.replace("std::path","crate::path"),true),r)).toThrow();
        }
        expect(src.match(/#\[derive\(/g)?.length).toBe(count);
      }
      // A separate unit test input for the derive pass only. This module
      // also contains handwritten functions, so it cannot take the pure
      // module route and does not count as a complete translation.
      const file=join(root,"rustc_session/src/diagnostics.rs"),src=readFileSync(file,"utf8");
      const target=index.target(file),base=target.slice(0,-3),r=resolver(file);
      expect(publicDiagnostics(rustTokens(src,true),r)).toBeUndefined();
      function declarations(text:string){
        const module=implementationItems(rustTokens(text,true),["struct","enum","impl","fn"],false)!;
        return module.items.filter(({d,kind})=>(kind==="struct"||kind==="enum")&&
          d.attrs[0]?.[0]==="derive").map(e=>e.d);
      }
      const ctx=r.recordIndex!(),rows=declarations(src);
      const {model,inputs,emit}=diagnosticPayloads(ctx,rows,{allowPrivate:true});
      expect(model.records.size).toBe(70);
      expect(()=>diagnosticPayloads(ctx,rows)).toThrow();
      expect(()=>diagnosticPayloads(ctx,declarations(src.replace("NonZero<u32>","NonZero<u64>")),{allowPrivate:true})).toThrow();
      emit();
      const declarationsOnly=["import { "+[...inputs].join(", ")+' } from "./diagnostics.rt";',
        ...[...model.records.values()].map(b=>b.declaration)].join("\n\n");
      expect(declarationsOnly).not.toContain("export interface InvalidLiteralSuffix");
      expect(declarationsOnly).toContain("interface InvalidLiteralSuffix");
      await Bun.write(target,declarationsOnly);providers.set(file,declarationsOnly);
      entries.push(target,base+".derive.ts",base+".rt.ts");
      for(const [k,v] of [["m",""],["d",".derive"],["api",".rt"]])
        imports.push("import * as "+k+" from "+JSON.stringify(base+v)+";");
      const {config,main}=await configure();
      for(const [i,count] of [19,32,8,70].entries()){
        const methods=readFileSync(entries[3*i+1],"utf8");
        expect(methods.match(/(?:_into_diag|_add_to_diag)</g)?.length).toBe(count);
      }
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
},180000);

const program=String.raw`
import { Location, BytePath, MessageError } from "@rc2ts/host";
import { NonZero } from "@rc2ts/compat";
const at=Location.caller("driver.rs",31,7);
const handle={} as api.DiagCtxtHandle<"session">,error={} as api.Level;
function check(ok:boolean,detail:string){if(!ok)throw Error(detail);}
class Name{
    constructor(readonly text:string){}
    as_str(){return this.text;}
    to_ident_string(){return this.text;}
    to_string(){return this.text;}
}
function symbol(text:string):api.Symbol{return new Name(text) as Name & api.Symbol;}
class Site{
    constructor(readonly start:number,readonly end:number){}
    lo(){return this.start;} hi(){return this.end;} is_empty(){return this.start===this.end;}
    ctxt(){return {outer_expn_data(){return {call_site:range(0,100)};}};}
    in_derive_expansion(){return false;}
    overlaps_or_adjacent(other:api.Span){return this.start<=other.hi()&&other.lo()<=this.end;}
    overlaps(other:api.Span){return this.start<other.hi()&&other.lo()<this.end;}
    shrink_to_lo(){return range(this.start,this.start);}
    shrink_to_hi(){return range(this.end,this.end);}
}
function range(a:number,b:number):api.Span{return new Site(a,b) as Site & api.Span;}
const span=range(5,9),second=range(10,15);
const feature=symbol("generic_const_exprs");
const diag=api.Diag.new(handle,error,"manual",at);
d.FeatureDiagnosticForIssue_add_to_diag({n:NonZero.new(76560)!},diag);
check(String(diag.diag!.children[0].messages[0][0]).includes("#76560"),"nonzero display");
const path=BytePath.from(new Uint8Array([0x61,0xff,0x62]));
check(d.FileWriteFail_into_diag({path,err:"錯誤"},handle,error,at).diag!.args.get("path")==="a�b","path display");
const stack=d.StackProtectorNotSupportedForTarget_into_diag({stack_protector:api.StackProtector.Strong,target_triple:{debug_tuple(){return "json-42";}}},handle,error,at).diag!;
check(stack.args.get("target_triple")==="json-42"&&stack.args.get("stack_protector")==="strong","target");
check(d.SplitDebugInfoUnstablePlatform_into_diag({debuginfo:api.SplitDebuginfo.Unpacked},handle,error,at).diag!.args.get("debuginfo")==="unpacked","split debug info");
const char=d.InvalidCharacterInCrateName_into_diag({span:null,character:"'",crate_name:feature,suggestion:{suggested_name:"my_crate"}},handle,error,at).diag!;
check(char.args.get("character")==="'\\''"&&char.children.length===2,"debug char");
const apple=d.AppleDeploymentTarget_into_diag({tag:m.AppleDeploymentTarget.Invalid,env_var:"OS",error:{to_string(){return "bad int";}}},handle,error,at).diag!;
check(apple.args.get("error")==="bad int","parse error");
const skipped=d.SkippingConstChecks_into_diag({unleashed_features:[
    {tag:m.UnleashedFeatureHelp.Named,span,gate:feature},{tag:m.UnleashedFeatureHelp.Unnamed,span:second}
]},handle,error,at).diag!;
check(skipped.children.length===2&&skipped.children[1].span.primary_spans[0]===second,"ordered helpers");
const nested=driver.IcePathError_into_diag({path,error:"wrong",env_var:{env_var:path}},handle,error,at).diag!;
check(nested.args.get("path")==="a�b"&&nested.args.get("error")==="wrong"&&
  !nested.args.has("env_var")&&String(nested.children[0].messages[0][0]).includes("a�b"),"nested diagnostic");
const none=driver.IcePathError_into_diag({path,error:"bad",env_var:null},handle,error,at).diag!;
check(!none.children.length&&none.args.get("error")==="bad","optional diagnostic");
const boxed=driver.UnstableFeatureUsage_into_diag({error:new MessageError("資料錯誤")},handle,error,at).diag!;
check(boxed.args.get("error")==="資料錯誤","dyn error display");
const owned=incremental.LoadDepGraph_into_diag({path,err:new MessageError("missing")},handle,error,at).diag!;
check(owned.args.get("path")==="a�b"&&owned.args.get("err")==="missing","owned path");
const borrowed=incremental.CreateIncrCompDir_into_diag({tag:"tmp",path,err:new MessageError("io")},handle,error,at).diag!;
check(borrowed.args.get("path")==="a�b"&&borrowed.args.get("tag")==="tmp","borrowed path");
const capture=captures.PreciseCaptureSelfAlias_into_diag({span,self_span:second,what:"trait"},handle,error,at).diag!;
check(Number(capture.code)===799&&capture.args.get("what")==="trait","code and label input");
console.log("ok");
`;

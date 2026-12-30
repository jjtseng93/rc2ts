import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join,relative,resolve} from "node:path";
import {delegateLint} from "../src/delegate-lint";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";

const compiler=realpathSync(resolve(import.meta.dir,"../compiler")),project=dirname(compiler);
const previous=join(project,"output"),file=join(compiler,"rustc_mir_transform/src/post_drop_elaboration.rs");
const provider=join(compiler,"rustc_const_eval/src/check_consts/post_drop_elaboration.rs");
const text=readFileSync(file,"utf8"),tokens=rustTokens(text,true);
const options=sourceOptions(["--compiler-targets"]);
const aliases=async(dir:string)=>(await Bun.file(join(dir,"tsconfig.json")).json())
  .compilerOptions.paths as Record<string,string[]>;

test("forwarded MIR lint preserves the shared name and the real const-eval checker on both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-delegate-lint-"));
  try{
    const sources=await passSources(dir),all=await aliases(previous);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const index=moduleIndex(compiler,out,hostCfg(arch,"linux"),undefined,undefined,sources,undefined,
        undefined,undefined,options.targets);
      const target=index.target(file),dep=join(previous,relative(out,index.target(provider)));
      const source=readFileSync(dep,"utf8");
      let content:string|undefined=source;
      const resolver=index.resolver(file,target,d=>d===provider?content:undefined,true);
      const ts=translate(text,target,resolver);
      expect(similarity(text,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("extends MirLint<$tcx>");
      expect(ts).toContain("check_consts.post_drop_elaboration.check_live_drops(tcx, body)");
      expect(ts).toContain("rustc_middle$mir$Body as Body");
      expect(ts).toContain("rustc_middle$ty$TyCtxt as TyCtxt");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts],[provider,source]]));
      // Reuse the actual provider and its transitive imports. Use the newly
      // emitted shared trait, lint and aliases, without modifying output/.
      const paths:Record<string,string[]>={};
      for(const [name,values] of Object.entries(all))paths[name]=values.map(v=>resolve(previous,v));
      for(const [name,values] of Object.entries(await aliases(out))){
        if(name.startsWith("types/")&&paths[name])continue;
        paths[name]=values.map(v=>resolve(out,v)===index.target(provider)?dep:resolve(out,v));
      }
      const cfg=join(dir,"tsconfig.json"),main=join(dir,"main.ts");
      await Bun.write(cfg,JSON.stringify({compilerOptions:{paths}}));
      const q=JSON.stringify;
      await Bun.write(main,[
        'import { CheckLiveDrops } from '+q(target)+';',
        'import { Queries, Input, Parsed } from '+q(join(project,"tests/live-drops-aot.ts"))+';',
        'import { RustcDoNotConstCheck } from '+q(dep.replace(/\.ts$/,".api.ts"))+';',
        'import { check_live_drops } from '+q(dep)+';',
        `const direct=new Queries();
check_live_drops(direct,new Input());
console.log(direct.events.length,direct.FlowSensitiveAnalysis.count);
const check=new CheckLiveDrops(),tcx=new Queries(),body=new Input();
console.log(check.name());
class Tool { readonly tag=1; }
body.source.attrs.push(new Tool(),new Parsed(RustcDoNotConstCheck,null));
check.run_lint(tcx,body);
console.log(tcx.events.length,tcx.FlowSensitiveAnalysis.count);
body.source.attrs.length=0;
tcx.enabled=false;
check.run_lint(tcx,body);
console.log(tcx.events.length,tcx.FlowSensitiveAnalysis.count);
tcx.enabled=true;
check.run_lint(tcx,body);
console.log(tcx.events.length,tcx.FlowSensitiveAnalysis.count);`
      ].join("\n"));
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+cfg,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("3 1\nCheckLiveDrops\n0 0\n0 0\n3 1\n");
      }
      const emit=(body=tokens)=>delegateLint(body,resolver.recordIndex!);
      for(const [before,after] of [
        ["run_lint(&self","run_lint(&mut self"],["body: &Body","body: &mut Body"],
        ["(tcx, body);","(body, tcx);"],["(tcx, body);","(tcx, body); side_effect();"],
        ["check_live_drops(","checking_enabled("],["::mir::*","::ty::*"]
      ])expect(emit(rustTokens(text.replace(before,after),true)),after).toBeUndefined();
      const head="export function check_live_drops(tcx: TyCtxt, body: mir.Body) {";
      expect(source).toContain(head);
      for(content of [undefined,source.replace(head,head.slice(7)),source.replace(head,head.replace("mir.Body","Body")),
          head+"}",head+'throw Error("unimplemented");}']){
        expect(emit()).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

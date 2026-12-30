import {test,expect} from "bun:test";
import {mkdtempSync,realpathSync,readFileSync,rmSync} from "node:fs";
import {dirname,join,relative,resolve} from "node:path";
import {tmpdir} from "node:os";
import {deferredDiagnostics} from "../src/deferred-diagnostics";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=realpathSync(resolve(import.meta.dir,"../compiler")),project=dirname(root);
const file=join(root,"rustc_lint/src/early/diagnostics.rs"),provider=join(root,"rustc_errors/src/decorate_diag.rs");
const previous=join(project,"output"),text=readFileSync(file,"utf8");
const options=sourceOptions(["--compiler-targets"]);
const paths=async(dir:string)=>(await Bun.file(join(dir,"tsconfig.json")).json())
  .compilerOptions.paths as Record<string,string[]>;

test("the consuming session adapter shares the real buffered diagnostic callback, including unwind",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-lint-session-"));
  try{
    const sys=join(dir,"library");
    for(const name of ["core","std"])await Bun.write(join(sys,name,"Cargo.toml"),
      '[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2021"\n'+
      (name==="std"?'[dependencies]\ncore={path="../core"}\n':""));
    await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::any;");
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod any;");
    await Bun.write(join(sys,"core/src/any.rs"),"pub trait Any:'static{fn type_id(&self)->TypeId;} pub struct TypeId(u64);");
    const originals=await paths(previous);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const index=moduleIndex(root,out,hostCfg(arch,"linux"),undefined,sys,[],undefined,undefined,undefined,options.targets);
      const target=index.target(file),buffer=index.target(provider),base=join(previous,relative(out,buffer));
      const original=readFileSync(base,"utf8");
      let code:string|undefined=original;
      const r=index.resolver(file,target,dep=>dep===provider?code:undefined,true);
      const ts=translate(text,target,r);
      expect(similarity(text,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("Diagnostic<$a, DiagAndSess<$_>>");
      expect(ts).toContain("return (self.callback)(dcx, level, self.sess)");
      const emit=(s:string)=>deferredDiagnostics(rustTokens(s,true),r.recordIndex!);
      expect(emit(text.replaceAll("DiagAndSess","Buffered").replaceAll("callback","invoke")))
        .toContain("(self.invoke)(dcx, level, self.sess)");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts],[provider,original]]));
      for(const name of ["decorate_diag.ts","decorate_diag.imports.ts","@decorate_diag.d.ts"])
        await Bun.write(join(dirname(buffer),name),Bun.file(join(dirname(base),name)));
      const global:Record<string,string[]>={};
      for(const [k,v] of Object.entries(originals))global[k]=v.map(x=>resolve(previous,x));
      for(const [k,v] of Object.entries(await paths(out)))global[k]=v.map(x=>resolve(out,x));
      const cfg=join(dir,"tsconfig.json"),main=join(dir,"main.ts"),q=JSON.stringify;
      await Bun.write(cfg,JSON.stringify({compilerOptions:{paths:global}}));
      await Bun.write(main,[
        'import {impl,type DiagAndSess} from '+q(target)+';',
        'import {DecorateDiagCompat} from '+q(buffer)+';',
        'import type {Any,DiagCtxtHandle,Level} from '+q(base.replace(/\.ts$/,".imports.ts"))+';',
        'import {Diag} from '+q(join(dirname(base),"diagnostic.state.ts"))+';',
        'import {Location} from '+q(join(project,"src/host-api.ts"))+';',
        'import type {Session} from "types/rustc_session";',
        `const at=Location.caller("adapter.rs",17,2);
const dcx={} as DiagCtxtHandle<"ctx">,level={} as Level;
const sess={} as Session,dispatch=impl<"ctx","session">();
const thrown=Error("unwind");
class Message{
    into_diag<L>(cx:DiagCtxtHandle<L>,l:Level){return Diag.new(cx,l,"method",at);}
}
const method=DecorateDiagCompat.from(new Message());
const lift=new DecorateDiagCompat({lift:(cx,l,_)=>Diag.new(cx,l,"lift",at)});
for(const carrier of [method,lift]){
    const d=dispatch.into_diag({callback:carrier.callback,sess},dcx,level);
    console.log(d.diag!.messages[0][0]);
}
let calls=0;
function create(fail:boolean):DiagAndSess<"session">{
    const callback=new DecorateDiagCompat({direct:<L>(cx:DiagCtxtHandle<L>,l:Level,value:Any)=>{
        if(value!==sess||l!==level)throw Error("argument");
        calls++;
        if(fail)throw thrown;
        return Diag.new(cx,l,"診斷🦀",at);
    }}).callback;
    return {callback,sess};
}
for(const fail of [false,true]){
    const record=create(fail);
    for(let i=0;i<2;i++){
        try {
            const d=dispatch.into_diag(record,dcx,level);
            if(d.dcx!==dcx||d.diag!.level!==level)throw Error("identity");
            console.log(d.diag!.messages[0][0]);
        }catch(e){
            if(i===0?e!==thrown:!(e instanceof TypeError))throw e;
            console.log(i===0?"unwind":"consumed FnOnce");
        }
    }
}
console.log(calls);`
      ].join("\n"));
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+cfg,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("method\nlift\n診斷🦀\nconsumed FnOnce\nunwind\nconsumed FnOnce\n2\n");
      }
      for(const [before,after] of [
        ["(dcx, level, self.sess)","(level, dcx, self.sess)"],
        ["self.sess)","&self.sess)"],["Diag<'b>","Diag<'sess>"],["FnOnce","FnMut"],
        ["DynSend +","DynSync +"],["&dyn Any","dyn Any"],["into_diag(self","into_diag(&self"]
      ]){
        const changed=text.replace(before,after);
        expect(changed).not.toEqual(text);
        expect(()=>translate(changed,target,r),after).toThrow();
      }
      code=original.replace("this.callback = FnOnce(callback);","this.callback = callback;");
      expect(()=>emit(text)).toThrow();
      code=undefined;
      expect(()=>emit(text)).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

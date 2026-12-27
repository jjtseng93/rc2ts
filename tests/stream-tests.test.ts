import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_ast/src/tokenstream/tests.rs");
const source=readFileSync(file,"utf8");

test("stream tests use the translated constructors and compare both iterator bounds",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-stream-tests-"));
  try{
    for(const arch of ["arm64","x64"]){
      const out=join(temp,arch),index=moduleIndex(root,out,hostCfg(arch).add("test")),target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("TokenStream.token_alone(TokenKind.Eq, DUMMY_SP)");
      expect(ts).toContain("assert_eq(iter.size_hint(), [1, Some(1)])");
      await index.writePaths(new Map([[file,ts]]),true);
      const config=join(out,"tsconfig.json"),caller=join(out,"import.ts");
      await Bun.write(caller,'import "./rustc_ast/src/tokenstream/tests";\n');
      const changed=source.replaceAll("test_token_stream_iter","測試").replace("TokenKind::Eq","TokenKind::Lt")
        .replace("let iter", "assert_eq!(ts.is_empty(), false); let iter");
      for(const [code,ok] of [[ts,true],[render(changed),true],[render(changed.replace("Some(1)","None")),false]] as const){
        await Bun.write(target,code);
        const {probe,causes,log}=buildProbe(temp,target,config);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,target],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode===0,run.stderr.toString()).toBe(ok);
          if(!ok)expect(run.stderr.toString()).toContain("assertion failed");
        }
        expect(Bun.spawnSync([process.execPath,caller],{cwd:out}).exitCode).toBe(0);
      }
      for(const [a,b] of [["TokenKind::Eq","TokenKind::Literal"],["DUMMY_SP);","other);"],
        ["ts.len()","ts.size_hint()"],["iter.size_hint()","iter.len()"],["Some(1)","1"],["Some(1)","Some(-1)"]]){
        expect(()=>render(source.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},120_000);

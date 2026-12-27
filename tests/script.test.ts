import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Script} from "../src/host-script";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {scriptProgram} from "../src/script-program";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test("byte indices, str boundaries and lazy LF/CRLF termination",()=>{
  const text=new Script.Slice(Buffer.from("🎁💡a🎁\r\n\n末\r"));
  expect(text.find("💡")).toBe(4);
  expect(text.rfind("🎁")).toBe(9);
  expect(text.slice(4,9).as_bytes()).toEqual(Buffer.from("💡a"));
  const rows=text.lines();
  for(const s of ["🎁💡a🎁","","末\r"])expect(rows.next()?.as_bytes()).toEqual(Buffer.from(s));
  expect(rows.next()).toBeNull();
  expect(rows.next()).toBeNull();
});

test("translate a Rust file filter and exercise ordered reads, slices, writes and errors",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-script-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_codegen_cranelift/scripts/filter_profile.rs"),src=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(temp,arch),cfg=hostCfg(arch);
      const idx=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true),ts=translate(src,target,r);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(.6);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(ts).toContain(".write_all(stack.as_bytes())");
      expect(ts).toContain("// Filter away uninteresting samples");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const {causes,probe,log}=buildProbe(temp,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      const input=join(temp,"輸入💡"),output=join(temp,"輸出 🎁"),marker="rustc_codegen_cranelift";
      const line=marker+";資料;malloc",start="rustc_interface::passes::start_codegen;";
      const ignored="rustc_symbol_mangling::test::report_symbol_names",driver=marker+"::driver::aot::module_codegen";
      for(const cmd of [[process.execPath,target],[probe]]){
        const run=(PROFILE=input,OUTPUT=output)=>Bun.spawnSync(cmd,{cwd:out,env:{...process.env,PROFILE,OUTPUT}});
        writeFileSync(output,"x".repeat(4096));
        writeFileSync(input,"skip 0\n"+marker+ignored+" 1\r\n🎁;"+start+line+";other 23\r\n"+marker+";"+driver+";free;more 3\n"+marker+" 4\r");
        const pass=run();
        expect(pass.exitCode,pass.stderr.toString()).toBe(0);
        expect(readFileSync(output,"utf8")).toBe(start+line+" 23\n"+driver+";free 3\n"+marker+" 4\r\n");
        writeFileSync(input,"");
        expect(run().exitCode).toBe(0);
        expect(readFileSync(output,"utf8")).toBe("");
        writeFileSync(input,line+" 1\nno-separator\n");
        expect(run().exitCode).toBe(101);
        expect(readFileSync(output,"utf8")).toBe(line+" 1\n");
        writeFileSync(input,new Uint8Array([255]));
        const invalid=run();
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stderr.toString()).toContain("Failed to read profile");
        expect(readFileSync(output,"utf8")).toBe(line+" 1\n");
        expect(run("").stdout.toString()).toContain("Usage:");
        expect(run(join(temp,"missing")).exitCode).toBe(1);
        writeFileSync(input,marker+" 1");
        expect(run(input,temp).exitCode).toBe(1);
      }
      const render=(s:string)=>scriptProgram(configuredItems(rustTokens(s,"docs"),cfg).tokens,r.recordIndex!().scope,true);
      expect(render(src.replaceAll("stack","堆疊").replace('"malloc"','"💡"'))).toContain('堆疊.find(MALLOC)');
      for(const [a,b] of [[".truncate(true)",".truncate(false)"],[".create(true)",""],["write_all","write"],[".find(",".other("],["use std::io::Write;",""],["continue;","break;"]]){
        expect(src).toContain(a);
        expect(()=>render(src.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},180000);

import {test,expect} from "bun:test";
import {resolve} from "node:path";
import {mkdtempSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {driverFragments,driverImplFragment,mainFragment} from "../src/driver-fragment";
import {Invocation,invoke} from "../src/driver-interface";
import {main} from "../output/rustc/src/main.partial";
import {Callbacks,Compilation,compiler_entrypoint} from "../output/rustc_driver/src/lib.partial";
import {compileRust} from "../src/rustc";

const root=resolve(import.meta.dir,"..");
const hello=resolve(root,"examples/hello.rs");
test("the driver regenerates from upstream and rejects changes to required calls",async()=>{
  for(const f of await driverFragments())expect(await Bun.file(f.target).text()).toBe(f.ts);
  const source=async (path:string)=>Bun.file(resolve(root,"compiler",path+".rs")).text();
  const entry=await source("rustc/src/main"),impl=await source("rustc_driver_impl/src/lib");
  await expect(mainFragment(entry.replace("::main()","::other()"))).rejects.toThrow("rustc main");
  await expect(driverImplFragment(impl.replace("callbacks.after_analysis","callbacks.after_other"))).rejects.toThrow("after_analysis");
});

test("simultaneous launches use independent options, query providers and outputs",async()=>{
  const a=new Invocation(["llvm-ir"],hello,"2021"),b=new Invocation(["mir"],hello,"2024");
  expect(await Promise.all([invoke(a,main),invoke(b,main)])).toEqual([0,0]);
  expect(a.options?.edition).toBe("2021");
  expect(b.options?.edition).toBe("2024");
  expect(a.options?.trimmed_def_paths).toBeTrue();
  expect(a.ir).toBe(await compileRust(hello));
  expect(b.ir).toBeUndefined();
  expect(a.mir).toBeUndefined();
  expect(b.mir).toBeDefined();
});

test("each Stop callback prevents later phases and still finishes diagnostics",async()=>{
  const stages=["after_crate_root_parsing","after_expansion","after_analysis"] as const;
  for(const [i,stage] of stages.entries()){
    const request=new Invocation(["llvm-ir"],hello);
    const callbacks=new Callbacks();
    callbacks[stage]=()=>Compilation.Stop;
    await compiler_entrypoint(request,callbacks);
    expect(request.events.includes("resolver_for_lowering")).toBe(i>0);
    expect(request.events.includes("full_analysis")).toBe(i>1);
    expect(request.events).not.toContain("codegen");
    expect(request.events.at(-1)).toBe("finish_diagnostics");
    expect(request.ir).toBeUndefined();
  }
  const deps=new Invocation(["dep-info"],hello);
  await compiler_entrypoint(deps,new Callbacks());
  expect(deps.depInfo).toBeTrue();
  expect(deps.events).not.toContain("full_analysis");
});

test("root CLI runs the translated entry and reports driver failures without artifacts",async()=>{
  const cwd=mkdtempSync(resolve(tmpdir(),"rustc-entry-"));
  try{
    function run(...args:string[]){
      const child=Bun.spawnSync([process.execPath,resolve(root,"rustc.ts"),...args],
        {cwd,stdin:Buffer.from("fn main( {"),env:{...process.env,RC2TS_TRACE:"1"}});
      return {status:child.exitCode,trace:child.stderr.toString().replaceAll("\\","/"),out:child.stdout.toString()};
    }
    const ok=run(hello,"--emit=llvm-ir");
    expect(ok.status).toBe(0);
    expect(ok.trace).toContain("output/rustc_driver_impl/src/lib.partial.ts");
    expect(ok.trace).toContain("run_compiler -> parse -> resolver_for_lowering -> full_analysis -> codegen -> link -> finish_diagnostics exit 0");
    const file=Bun.file(resolve(cwd,"hello.ll"));
    expect(await file.text()).toBe(await compileRust(hello)+"\n");
    await file.delete();
    expect(run(hello,"--emit=ts=-").trace).toBe("");
    for(const [args,message] of [
      [[hello,"--emit=bogus"],"unknown emission"],
      [[hello,"--edition=9999"],"unsupported edition"],
      [["--emit=llvm-ir"],"no input filename"],
      [["--emit=llvm-ir","-"],"unclosed delimiter"]
    ] as const){
      const failed=run(...args);
      expect(failed.status).toBe(1);
      expect(failed.out).toBe("");
      expect(failed.trace).toContain("error: "+message);
      expect(failed.trace).toContain("output/rustc_driver_impl/src/lib.partial.ts");
      expect(failed.trace).toContain("exit 1");
      expect(failed.trace).not.toContain(" -> codegen");
      expect(readdirSync(cwd)).toEqual([]);
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

test("stdin preserves UTF-8 for both emitters and rejects malformed input",async()=>{
  const cwd=mkdtempSync(resolve(tmpdir(),"rustc-stdin-"));
  try{
    const run=(stdin:Buffer)=>Bun.spawnSync([process.execPath,resolve(root,"rustc.ts"),"-","--emit=ts,llvm-ir"],{cwd,stdin});
    const source='fn main() { println!("台灣🌏"); }';
    expect(run(Buffer.from(source)).exitCode).toBe(0);
    expect(await Bun.file(resolve(cwd,"rust_out.ts")).text()).toContain("台灣🌏");
    const ir=await Bun.file(resolve(cwd,"rust_out.ll")).text();
    await Bun.write(resolve(cwd,"text.rs"),source);
    expect(ir).toBe(await compileRust(resolve(cwd,"text.rs"))+"\n");
    const bad=run(Buffer.from([255]));
    expect(bad.exitCode).toBe(1);
    expect(bad.stderr.toString()).toContain("invalid UTF-8");
    expect(await Bun.file(resolve(cwd,"rust_out.ll")).text()).toBe(ir);
  }finally{rmSync(cwd,{recursive:true,force:true});}
});

test("TS-only translation validates UTF-8 even in comments, from files, stdin and trees",async()=>{
  const cwd=mkdtempSync(resolve(tmpdir(),"rustc-utf8-"));
  try{
    const good=Buffer.from('\uFEFF// 台灣🌏\uFFFD\nfn main() { println!("👩🏽‍💻\uFFFD"); }');
    const bad=Buffer.concat([Buffer.from("// \uFFFD"),Buffer.of(0xf0,0x9f,0x91),Buffer.from("\nfn main(){}")]);
    const run=(input:string,flags:string[],stdin?:Buffer)=>Bun.spawnSync(
      [process.execPath,resolve(root,"rustc.ts"),input,"--emit=ts",...flags],{cwd,stdin});
    const output=resolve(cwd,"out.ts");
    expect(run("-",["-o",output],good).exitCode).toBe(0);
    const expected=await Bun.file(output).text();
    expect(expected).toContain("👩🏽‍💻\uFFFD");
    await Bun.write(resolve(cwd,"tree/bad.rs"),bad);
    for(const input of ["-","tree/bad.rs","tree"]){
      const result=run(input,input==="tree"?["--out-dir","out"]:["-o",output],input==="-"?bad:undefined);
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain("invalid UTF-8");
      expect(await Bun.file(output).text()).toBe(expected);
    }
    expect(await Bun.file(resolve(cwd,"out/bad.ts")).exists()).toBeFalse();
  }finally{rmSync(cwd,{recursive:true,force:true});}
});

function compileProbe(cwd:string,entry:string){
  const probe=resolve(cwd,process.platform==="win32"?"probe.exe":"probe");
  const build=Bun.spawnSync([process.execPath,"compile","--no-script","--aot","--explain=json",
    "--tsconfig-override=output/tsconfig.json",entry,"--outfile",probe],{cwd:root});
  const log=build.stdout.toString()+"\n"+build.stderr.toString();
  if(build.exitCode!==0)throw Error(log);
  const summary=log.split("\n").find(line=>line.startsWith("{") && line.includes('"causes":'));
  if(!summary)throw Error("missing AOT summary\n"+log);
  expect(JSON.parse(summary).causes).toBe(0);
  return probe;
}

test("native token and parser probes agree with JIT on UTF-8 comments with zero causes",()=>{
  const cwd=mkdtempSync(resolve(tmpdir(),"rustc-comments-aot-"));
  try{
    const text="臺灣👩🏽‍💻🇹🇼e\u0301";
    const stdin=Buffer.from(`//! ${text}\n/** outer /* nested */ */fn main(){/*! inner */println!("${text}");}`);
    for(const entry of ["tests/parse-aot.ts","tests/cursor-aot.ts","tests/parser-aot.ts"]){
      const probe=compileProbe(cwd,entry);
      const jit=Bun.spawnSync([process.execPath,entry],{cwd:root,stdin});
      const native=Bun.spawnSync([probe],{cwd,stdin});
      expect(jit.exitCode).toBe(0);
      expect(native.exitCode).toBe(0);
      expect(native.stdout.equals(jit.stdout)).toBeTrue();
      expect(native.stdout.toString()).toContain(text);
      if(entry!=="tests/parser-aot.ts")expect(native.stdout.toString()).toContain("outer /* nested */");
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
},60000);

test("native AOT preserves the driver path, exit status and IR with zero causes",async()=>{
  const cwd=mkdtempSync(resolve(tmpdir(),"rustc-driver-aot-"));
  try{
    const probe=compileProbe(cwd,"tests/driver-aot.ts");
    const result=Bun.spawnSync([probe,hello],{cwd});
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe(await compileRust(hello)+"\n");
    const broken=resolve(cwd,"broken.rs");
    await Bun.write(broken,"fn main( {");
    const failed=Bun.spawnSync([probe,broken],{cwd});
    expect(failed.exitCode).toBe(1);
    expect(failed.stdout.length).toBe(0);
    expect(failed.stderr.toString()).toContain("unclosed delimiter");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},60000);

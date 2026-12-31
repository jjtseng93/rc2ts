import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const source=(name:string)=>readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/tests/run",name+".rs"),"utf8");
const caught=source("catch_unwind"),overflow=source("int_overflow");
const std=`pub mod panicking {pub fn set_hook(){}}
pub mod panic {pub use crate::panicking::set_hook;pub fn catch_unwind(){}}
pub mod process {pub fn abort()->!{loop{}}}
pub mod env {pub fn args(){}}
pub use core::ops;`;
const core=`pub mod ops {pub mod function {pub trait FnOnce<T>{type Output;}}pub use function::FnOnce;}`;

async function fixture(dir:string,input:string,cfg:Set<string>,library=std){
  const root=join(dir,"packages"),out=join(dir,"out"),sys=join(dir,"sys");
  for(const [pkg,folder] of [["app",root],["std",sys],["core",sys]]){
    await Bun.write(join(folder,pkg,"Cargo.toml"),'[package]\nname="'+pkg+'"\nversion="1.0.0"\nedition="2024"\n');
  }
  await Bun.write(join(sys,"core/src/lib.rs"),core);
  await Bun.write(join(sys,"std/src/lib.rs"),library);
  const file=join(root,"app/src/main.rs");
  await Bun.write(file,input);
  const index=moduleIndex(root,out,cfg,new Map(),sys);
  const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
  const ts=translate(input,target,resolver);
  await Bun.write(target,ts);
  await index.writePaths(new Map([[file,ts]]));
  return {ts,target,config:join(out,"tsconfig.json")};
}

async function run(dir:string,input:string,cfg:Set<string>,output:string,abort=false){
  const {ts,target,config}=await fixture(dir,input,cfg);
  const {causes,log,probe}=buildProbe(dir,target,config);
  expect(causes,log).toBe(0);
  for(const cmd of [[process.execPath,"--tsconfig-override="+config,target],[probe]]){
    const result=Bun.spawnSync(cmd,{cwd:dir});
    expect(result.stdout.toString(),result.stderr.toString()).toBe(output);
    if(abort)expect(result.signalCode).toBe("SIGABRT");
    else expect(result.exitCode,result.stderr.toString()).toBe(0);
  }
  return ts;
}

test("unboxed rust-call and checked or wrapping pointer addition run on both target configurations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-panic-"));
  try{
    for(const arch of ["arm64","x64"]){
      const debug=hostCfg(arch,"linux"),release=new Set(debug);
      release.delete("debug_assertions");
      const a=await run(join(dir,arch+"-catch"),caught,debug,"Caught\n");
      expect(similarity(caught,a)).toBeGreaterThanOrEqual(.6);
      expect(a).toContain('"rust-call": function call_once');
      const b=await run(join(dir,arch+"-checked"),overflow,debug,"Success\n",true);
      expect(b).toContain("isize.add(");
      expect(b).not.toContain("unsafe:");
      const c=await run(join(dir,arch+"-wrap"),overflow,release,"Success\n",true);
      expect(c).toContain("unsafe:");
      expect(c).not.toContain("isize.add(");
      expect(similarity(overflow,c)).toBeGreaterThanOrEqual(.6);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);


test("tuple declarations resolve out of order and each FnOnce adapter is invoked once",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-call-once-"));
  try{
    const input=caught.replaceAll("Wrapper","Task").replaceAll("_args","_unit")
      .replace("struct Task<A>(A);","").replace("fn main()","struct Task<A>(A);\nfn main()")
      .replace("Box::new(|_| {})",'Box::new(|_info| { println!("捕捉❗"); })')
      .replace("|| panic!()",'move || panic!("內部訊息")')
      .replace('println!("Caught");',`let f=Task(||println!("正常執行"));
        let second=std::panic::catch_unwind(f);
        assert!(second.is_ok());
        println!("已完成🔍");`);
    const ts=await run(dir,input,hostCfg("x64","linux"),"捕捉❗\n正常執行\n已完成🔍\n");
    expect(ts).toContain("function Task<");
    expect(ts).toContain("..._unit: []");
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

test("target pointer width and active cfg select the hook or the fallthrough block",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-panic-width-"));
  try{
    const input=overflow.replace('"Success"','"溢位"').replace('"Success"','"正常路徑"');
    const checked=hostCfg("arm64","linux");
    checked.delete("target_pointer_width=64");checked.add("target_pointer_width=32");
    const ts=await run(join(dir,"checked"),input,checked,"溢位\n",true);
    expect(ts).toContain("isize32 as isize");
    expect(ts).not.toContain("正常路徑");
    checked.delete("debug_assertions");
    await run(join(dir,"unchecked"),input,checked,"正常路徑\n",true);
    checked.add("overflow_checks");
    await run(join(dir,"explicit"),input,checked,"溢位\n",true);
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

test("host failures stay outside a typed panic boundary, even from a hook",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-hook-failures-"));
  try{
    const {config}=await fixture(dir,caught,hostCfg("arm64","linux"));
    const entry=join(dir,"boundary.ts");
    await Bun.write(entry,`import std, {isize, isize32} from "@rc2ts/events";
      const api=std.panic;
      const ok=api.catch_unwind({"rust-call": (...args:[])=>args.length});
      if(!ok.is_ok() || ok.unwrap()!==0)throw Error("wrong ABI");
      const caught=api.catch_unwind(()=>std.panic_("領域"));
      if(!caught.is_err()||caught.unwrap_err()!=="領域")throw Error("wrong payload");
      let count=0;
      try{ api.catch_unwind(()=>{throw "領域";}); }catch(e){if(e==="領域")count++;}
      std.panic.set_hook(()=>{throw "領域";});
      try{ api.catch_unwind(()=>std.panic_("領域")); }catch(e){if(e==="領域")count++;}
      std.panic.set_hook(()=>{});
      try{ api.catch_unwind(()=>{throw RangeError("host");}); }catch(e){if(e instanceof RangeError)count++;}
      if(count!==3)throw Error("swallowed host error");
      if(isize.MAX!==9223372036854775807n||isize32.MAX!==2147483647n)throw Error("width");
      if(!api.catch_unwind(()=>isize.add(isize.MAX,1n)).is_err())throw Error("checked");
      if(isize.cast(isize.MAX+1n)!==isize.MIN||isize32.cast(isize32.MAX+1n)!==isize32.MIN)throw Error("wrap");
    `);
    const {causes,log,probe}=buildProbe(dir,entry,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override="+config,entry],[probe]]){
      const p=Bun.spawnSync(cmd,{cwd:dir});
      expect(p.exitCode,p.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

test("reject wrong trait dispatch, callback reuse, unsupported cfgs and shadowed hooks",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-panic-reject-"));
  try{
    const cfg=hostCfg("x64","linux");
    const reject=[
      caught.replace('extern "rust-call"','extern "C"'),
      caught.replace("fn call_once","fn invoke"),
      caught.replace("type Output = R","type Output = ()"),
      caught.replace("(self.0)()","(self.0)(); (self.0)()"),
      caught.replace("FnOnce<()>","FnMut<()>"),
      caught.replace("struct Wrapper<A>(A)","struct Wrapper<A>(bool)"),
      caught.replace("let result = std::panic::catch_unwind(Wrapper(|| panic!()));",
        "let f=Wrapper(||panic!()); std::panic::catch_unwind(f); let result=std::panic::catch_unwind(f);"),
      caught.replace("|| panic!()","|| external()"),
      overflow.replace("isize::MAX","usize::MAX")
    ];
    for(const [i,input] of reject.entries())await expect(fixture(join(dir,"input"+i),input,cfg)).rejects.toThrow();
    const libraries=[
      std.replace("pub use crate::panicking::set_hook;","pub fn set_hook(){}"),
      std.replace("pub use core::ops;","pub mod ops {pub trait FnOnce<T>{}}"),
      std.replace("fn catch_unwind","fn other")
    ];
    for(const [i,library] of libraries.entries())await expect(fixture(join(dir,"lib"+i),caught,cfg,library)).rejects.toThrow();
    const off=overflow.replace("unsafe {","unsafe { missing();");
    const emitted=await fixture(join(dir,"disabled"),off,cfg);
    expect(emitted.ts).not.toContain("missing");
    cfg.delete("debug_assertions");
    await expect(fixture(join(dir,"enabled"),off,cfg)).rejects.toThrow();
    cfg.add("target_pointer_width=32");
    await expect(fixture(join(dir,"width"),overflow,cfg)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

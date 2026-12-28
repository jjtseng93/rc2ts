import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {fluentInputs} from "../src/fluent-input";
import {auditProbe,buildProbe} from "./native-audit";
import {run} from "./fluent-aot";
import {format_diag_message as format, DiagMessageAddArgForDiagMessage as start,
  DiagMessageAddArgForEagerDiagMessageBuilder as add, EagerDiagMessageBuilder} from "../output/rustc_errors/src/formatting";
import {register_functions} from "../output/rustc_error_messages/src/lib.fluent";
import {FluentBundle} from "../src/host-fluent";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");
const input=join(compiler,"rustc_errors/src/formatting.rs"),source=read(input);
const target=join(output,"rustc_errors/src/formatting.ts"),code=read(target);
const fragment="rustc_error_messages/src/lib";
test("Fluent selects preserve text, typed arguments, escaped delimiters and lazy branches",()=>{
  run();
  const msg={inline:'{$n ->\n [0] {"{"}empty{"}"}\n [one] {$one}\n *[other] {STREQ($name, "一🐂") ->\n   [true] {$name} × {$n}\n  *[false] {"\\U01F431"}\n }\n}'};
  const args=new Map<string,number|string>();
  args.set("n",0);
  expect(format(msg,args)).toBe("{empty}");
  args.set("n",1);
  expect(()=>format(msg,args)).toThrow("unknown Fluent variable");
  args.set("one","{$n}");args.set("n",-1);
  expect(format(msg,args)).toBe("{$n}");
  args.set("name","一🐂");args.set("n",19);
  expect(format(msg,args)).toBe("一🐂 × 19");
  args.set("name","other");
  expect(format(msg,args)).toBe("🐱");
  expect(format({inline:"中\n    next\n      末"},args)).toBe("中\nnext\n  末");
  expect(format("{$raw}",args)).toBe("{$raw}");
  const b=start.arg({inline:"{$b} {$n}"},"n",9007199254740993n);
  expect(add.arg(b,"b",false)).toBe(b);
  expect(EagerDiagMessageBuilder.format(b)).toBe("false 9007199254740993");
  expect(()=>add.arg(b,"b",true)).toThrow("already exists");
  expect(()=>add.arg(b,"s",2**53)).toThrow();
  expect(()=>start.arg("done","b",true)).toThrow("eagerly format");
  expect(()=>format({inline:"{$n}"},new Map([["n",2**31]]))).toThrow("i32");
  const bundle=FluentBundle.new(["en-US"]);
  register_functions(bundle);
  expect(()=>register_functions(bundle)).toThrow("Failed to add");
  for(const inline of ["","}","{","{STREQ($n)}","{OTHER()}","{STREQ($n,$n)}","{$n ->\n [one] bad\n}",
    "{$n ->\n *[other] double\n *[two] default\n}","{$n}".repeat(101),"x\nentry = y"])
    expect(()=>format({inline},args)).toThrow();
});

test("both caller and translated support module pass unchanged in native code",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-fluent-aot-"));
  try{
    const registration=read(join(compiler,fragment+".rs")).match(/pub fn register_functions[^]*?\n}/)![0];
    const projected=join(output,fragment+".fluent.ts");
    expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
    expect(similarity("pub use fluent_bundle::{self,FluentValue};"+registration,read(projected))).toBeGreaterThanOrEqual(.6);
    for(const f of [target,projected])expect(auditProbe(work,f).causes).toBe(0);
    const caller=join(import.meta.dir,"fluent-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const result=Bun.spawnSync(cmd,{cwd:root});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

async function deps(dir:string){
  const paths:string[]=[];
  async function crate(name:string,version:string,files:Record<string,string>,options=""){
    const path=join(dir,name);
    paths.push(path);
    await Bun.write(join(path,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"\n'+options);
    for(const [file,text] of Object.entries(files))await Bun.write(join(path,"src",file+".rs"),text);
  }
  await crate("tracing","0.1.44",{lib:'mod macros;',macros:'#[macro_export] macro_rules! debug { ($($t:tt)*) => {} } #[macro_export] macro_rules! trace { ($($t:tt)*) => {} }'});
  await crate("fluent-bundle","0.16.0",{
    lib:'mod args; mod resource; pub use args::FluentArgs; pub use resource::FluentResource; pub enum FluentValue{} pub type FluentBundle<R> = bundle::FluentBundle<R,intl_memoizer::IntlLangMemoizer>;',
    args:'pub struct FluentArgs {} impl FluentArgs { pub fn with_capacity(capacity:usize)->Self { Self{} } }',
    resource:'pub struct FluentResource {} impl FluentResource { pub fn try_new(source:String)->Result<Self,(Self,Vec<ParserError>)> { Ok(Self{}) } }'
  });
  await crate("unic-langid","0.9.6",{lib:'pub use unic_langid_macros_impl::langid;'},'[dependencies]\nunic-langid-macros-impl="0.9"');
  await crate("unic-langid-macros-impl","0.9.6",{lib:'#[proc_macro_hack] pub fn langid(input:TokenStream)->TokenStream { input }'},'[lib]\nproc-macro=true');
  return paths;
}
test("both cfgs resolve API origins, propagate names and reject changed registration and callback order",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-fluent-"));
  try{
    const origins=await deps(work),{targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(compiler,join(work,arch),hostCfg(arch),new Map(),"../rust/library",origins,undefined,undefined,undefined,targets);
      const dest=index.target(input),resolver=index.resolver(input,dest,()=>undefined,true);
      const render=(s:string)=>translate(s,dest,resolver);
      expect(render(source)).toBe(code.replace(/^\/\/ Generated by rc2ts\.\n/,""));
      expect(render(source.replaceAll("format_diag_messages","join_diagnostics"))).toContain("function join_diagnostics(");
      expect(()=>render(source.replace("set_use_isolating(false)","set_use_isolating(true)"))).toThrow();
      expect(()=>render(source.replace("args.set(k.clone(), v.clone())","args.set(v.clone(), k.clone())"))).toThrow();
      const ctx=resolver.recordIndex!(),s=ctx.scope;
      const reg=s.find(["register_functions"])!,raw=reg.owner.source(),items=new Map(raw.items);
      const d=items.get(reg.name)!;
      items.set(reg.name,{...d,row:d.row.map(t=>t==="=="?"!=":t)});
      const bad={...reg.owner,source:()=>({...raw,items})};
      expect(()=>fluentInputs({...ctx,scope:{...s,find:p=>p[0]===reg.name?{...reg,owner:bad}:s.find(p)}})).toThrow();
      expect(()=>fluentInputs({...ctx,scope:{...s,find:p=>p[0]==="FluentArgs"?undefined:s.find(p)}})).toThrow("FluentArgs");
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

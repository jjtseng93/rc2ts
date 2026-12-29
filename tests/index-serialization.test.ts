import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translationIndex} from "../src/main";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {verify} from "./index-serialization-aot";
import {DefId,Span,ThreadLocalIndex} from "../output/rustc_public/src/lib.indices";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");
const path="rustc_public/src/",file=join(compiler,path+"tests.rs"),entry=join(output,path+"tests.ts");
const source=read(file),code=read(entry);

test("tuple index serializers preserve every usize bit, receiver identity and failure in JIT and AOT",()=>{
  verify();
  expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
  // Count both complete macro definitions, each imported tuple and call
  // exactly once, including the runtime import on the generated side.
  const src=(id:string)=>read(join(compiler,path+id+".rs"));
  const t=src("ty/tys"),parts=[t.slice(t.indexOf("macro_rules! index_impl"),t.indexOf("pub(crate) use index_impl"))];
  for(const [name,id] of Object.entries({CrateNum:"lib",DefId:"crate_def",Layout:"abi",AllocId:"mir/alloc",Ty:"ty/tys",
    TyConstId:"ty/tys",MirConstId:"ty/tys",Span:"ty/tys",VariantIdx:"ty/tys",InstanceDef:"mir/mono"}).sort(([a],[b])=>a<b?-1:a>b?1:0)){
    const rust=src(id);
    parts.push(rust.match(new RegExp("pub struct "+name+"\\(.*?;"))![0],rust.match(new RegExp("(?:serialize_)?index_impl!\\("+name+"\\);"))![0]);
  }
  expect(similarity(parts.join("\n"),read(join(output,path+"ty/tys.index_impl.ts")))).toBeGreaterThanOrEqual(.6);
  for(const bad of [-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,-1n,1n<<64n]){
    expect(()=>DefId.to_val(bad)).toThrow();
  }
  expect(()=>Span.to_index(DefId.to_val(1))).toThrow();
  expect(()=>Span.make(1,Symbol("thread") as typeof ThreadLocalIndex)).toThrow();
  const failed={ok:false,error:"寫入錯誤🦀"} as const;
  const sink={Ok:0,Error:"",serialize_u64(n:number|bigint){expect(n).toBe(13n);return failed;}};
  expect(Span.serialize(Span.to_val(13n),sink)).toBe(failed);
  expect(()=>DefId.serialize(Span.to_val(13n),sink)).toThrow();
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-json-"));
  try{
    for(const f of [entry,join(import.meta.dir,"index-serialization-aot.ts")]){
      const native=buildProbe(dir,f);
      expect(native.causes,native.log).toBe(0);
      for(const cmd of [[process.execPath,f],[native.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:root});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

// Minimal locked declarations used solely for source-resolution tests.
// The compiler audit reads the full registry sources.
async function fixture(dir:string){
  const lock=join(dir,"Cargo.lock");
  const names=["serde","serde_core","serde_json"],version="1.0.250";
  await Bun.write(lock,names.map(name=>'[[package]]\nname="'+name+'"\nversion="'+version+'"\nsource="registry+https://example.invalid"\n').join("\n"));
  const base=(name:string)=>join(dir,name+"-"+version);
  for(const name of names){
    await Bun.write(join(base(name),"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"\n'+
      (name==="serde"?'[dependencies]\nserde_core="1"\n':''));
  }
  await Bun.write(join(base("serde"),"src/lib.rs"),"pub use serde_core::ser::{Serialize,Serializer};");
  await Bun.write(join(base("serde_core"),"src/lib.rs"),"pub mod ser;");
  await Bun.write(join(base("serde_core"),"src/ser/mod.rs"),"pub trait Serialize{} pub trait Serializer{} mod impls;");
  const impls=join(base("serde_core"),"src/ser/impls.rs");
  await Bun.write(impls,`
    macro_rules! primitive_impl {
      ($ty:ident,$method:ident $($cast:tt)*) => {
        impl Serialize for $ty {
          #[inline] fn serialize<S>(&self, serializer:S)->Result<S::Ok,S::Error> where S:Serializer,{
            serializer.$method(*self $($cast)*)
          }
        }
      }
    }
    primitive_impl!(usize, serialize_u64 as u64);
  `);
  await Bun.write(join(base("serde_json"),"src/lib.rs"),"pub mod ser; pub use ser::to_string;");
  await Bun.write(join(base("serde_json"),"src/ser.rs"),`
    pub fn to_string<T>(value:&T)->Result<String> where T:?Sized+Serialize,{
      let vec=tri!(to_vec(value)); let string=unsafe{String::from_utf8_unchecked(vec)}; Ok(string)
    }
    pub fn to_vec<T>(value:&T)->Result<Vec<u8>> where T:?Sized+Serialize,{
      let mut writer=Vec::with_capacity(128);tri!(to_writer(&mut writer,value));Ok(writer)
    }
    pub fn to_writer<W,T>(writer:W,value:&T)->Result<()> where W:io::Write,T:?Sized+Serialize,{
      let mut ser=Serializer::new(writer);value.serialize(&mut ser)
    }
    fn serialize_u64(self,value:u64)->Result<()>{self.formatter.write_u64(&mut self.writer,value).map_err(Error::io)}
  `);
  return {impls,options:sourceOptions(["--compiler-targets","--library=../rust/library","--registry="+dir,"--lockfile="+lock])};
}

test("macros, tuple and marker identity, serde sources and all ten test calls are verified",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-serde-"));
  try{
    const {impls,options}=await fixture(dir);
    function runner(arch:string){
      const out=join(dir,arch),index=translationIndex(compiler,out,hostCfg(arch),options),dest=index.target(file);
      const resolver=index.resolver(file,dest,()=>undefined,true);
      const render=(s:string)=>translate(s,dest,resolver);
      return {index,render,out};
    }
    for(const arch of ["arm64","x64"]){
      const {index,render,out}=runner(arch),ts=render(source);
      expect(ts).toBe(code.replace(/^\/\/ Generated by rc2ts\.\n/,""));
      await index.writePaths(new Map([[file,ts]]));
      for(const name of ["ty/tys.index_impl","abi.indices","lib.indices","crate_def.indices","mir/alloc.indices","mir/mono.indices","ty.indices"]){
        const key=path+name+".ts";
        expect(read(join(out,key))).toBe(read(join(output,key)));
      }
      expect(render(source.replace("2), \"2\"","9007199254740993), \"測試🦀\""))).toContain('9007199254740993n), "測試🦀"');
      for(const [from,to] of [
        ["crate::abi::Layout","crate::mir::Layout"],["DefId::to_val","DefId::from"],
        ["to_string(&value)","to_string(&expected_json)"],["CrateNum(1, ThreadLocalIndex)","CrateNum::to_val(1)"],
        ["to_val(3)","to_val(18446744073709551616)"],["serde::Serialize","serde::Deserialize"],
      ])expect(()=>render(source.replace(from,to))).toThrow();
    }
    await Bun.write(impls,read(impls).replace("serialize_u64","serialize_u32"));
    expect(()=>runner("arm64").render(source)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},150_000);

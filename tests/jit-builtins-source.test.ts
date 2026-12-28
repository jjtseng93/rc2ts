import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";

const root=resolve(import.meta.dir,".."),path="rustc_codegen_cranelift/src/compiler_builtins";
const source=readFileSync(join(root,"compiler",path+".rs"),"utf8");

test("extern macros resolve through an independent build dependency and validate the declaration and registration together",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-build-source-"));
  try{
    const src=join(tmp,"src"),out=join(tmp,"out"),sys=join(tmp,"sys"),cache=join(tmp,"cache");
    const file=join(src,"sample/src/lib.rs");
    const dep=(name:string)=>join(cache,name+"-1.0.0");
    const ir=dep("cranelift-codegen"),meta=dep("cranelift-codegen-meta"),shared=dep("cranelift-codegen-shared"),jit=dep("cranelift-jit");
    const dirs=[ir,meta,shared,jit];
    for(const [name,dir,deps] of [
      ["sample",join(src,"sample"),'[dependencies]\ncranelift-codegen="1"\ncranelift-jit="1"'],
      ["core",join(sys,"core"),""],["std",join(sys,"std"),""],
      ["cranelift-codegen",ir,'[build-dependencies]\ncranelift-codegen-meta="1"'],
      ["cranelift-codegen-meta",meta,'[dependencies]\ncranelift-codegen-shared="1"'],
      ["cranelift-codegen-shared",shared,""],["cranelift-jit",jit,""],
    ])await Bun.write(join(dir,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2024"\n'+deps+"\n");
    const put=(base:string,s:string)=>Bun.write(join(base,"src/lib.rs"),s);
    await put(join(sys,"core"),"pub mod ffi {pub enum c_void {} pub mod primitives{pub type c_int=i32;}pub use primitives::c_int;}");
    await put(join(sys,"std"),"pub use core::ffi;");
    await put(jit,`pub struct JITBuilder{symbols:HashMap<String,SendWrapper<*const u8>>,}
      impl JITBuilder{pub fn symbol<K>(&mut self,name:K,ptr:*const u8)->&mut Self where K:Into<String>, {
        self.symbols.insert(name.into(),SendWrapper(ptr));self
      }}`);
    await put(ir,"pub mod ir;");
    await Bun.write(join(ir,"src/ir/mod.rs"),"pub mod types; pub use types::Type;");
    await Bun.write(join(ir,"src/ir/types.rs"),`pub struct Type(u16);pub const INVALID:Type=Type(0);
      include!(concat!(env!("OUT_DIR"),"/types.rs"));`);
    await Bun.write(join(ir,"build.rs"),`use cranelift_codegen_meta as meta;
      fn main(){let out_dir=env::var("OUT_DIR").unwrap();meta::generate(&isas,&out_dir,&isle_dir);}`);
    await put(shared,"pub mod constants;");
    const constants=join(shared,"src/constants.rs");
    await Bun.write(constants,"pub const LANE_BASE:u16=0x30;");
    await put(meta,`mod cdsl;mod shared;mod gen_types;
      pub fn generate(){generate_rust_for_shared_defs(&shared_defs,isas,out_dir)?;}
      fn generate_rust_for_shared_defs(){gen_types::generate("types.rs",out_dir)?;}`);
    await Bun.write(join(meta,"src/gen_types.rs"),`fn generate(){emit_types(&mut fmt);fmt.write(filename,out_dir)?;}
      fn emit_types(){for ty in cdsl_types::ValueType::all_lane_types().map(cdsl_types::ValueType::from) {emit_type(&ty,fmt);}}
      fn emit_type(){
        let name=ty.to_string().to_uppercase();let number=ty.number();fmt.doc_comment(&ty.doc());
        fmtln!(fmt,"pub const {}: Type = Type({:#x});\\n",name,number);
      }`);
    for(const dir of ["cdsl","shared"])await Bun.write(join(meta,"src",dir,"mod.rs"),"pub mod types;");
    await Bun.write(join(meta,"src/shared/types.rs"),`enum Int{I32=32,I64=64}
      fn next(){match self.index{0=>Some(Int::I32),1=>Some(Int::I64),_=>return None,}}`);
    await Bun.write(join(meta,"src/cdsl/types.rs"),`
      use crate::shared::types as shared_types;
      use cranelift_codegen_shared::constants;
      impl ValueType{
        pub fn all_lane_types()->LaneTypeIterator{LaneTypeIterator::new()}
        fn number(){match self{ValueType::Lane(l)=>l.number(),}}
        fn fmt(){match self{ValueType::Lane(l)=>l.fmt(f),}}
        fn from(){ValueType::Lane(lane)}
      }
      impl LaneTypeIterator{fn next(){if let Some(i)=self.int_iter.next(){Some(LaneType::from(i))}}}
      impl LaneType{
        fn fmt(){match self{LaneType::Int(_)=>write!(f,"i{}",self.lane_bits()),}}
        fn lane_bits(){match self{LaneType::Int(ref i)=>*i as u64,}}
        pub fn number(self)->u16{constants::LANE_BASE + match self {
          LaneType::Int(shared_types::Int::I32)=>3,
          LaneType::Int(shared_types::Int::I64)=>5,
        }}
      }`);
    async function build(rs=source,arch="arm64",packages=dirs){
      await Bun.write(file,rs);
      const flags=hostCfg(arch);flags.add("feature=jit");
      const idx=moduleIndex(src,out,flags,new Map(),sys,packages),dest=idx.target(file);
      const ts=translate(rs,dest,idx.resolver(file,dest,()=>undefined,true));
      await idx.writePaths(new Map([[file,ts]]));
      return {ts,lanes:readFileSync(join(out,"sample/src/lib.lanes.ts"),"utf8")};
    }
    for(const arch of ["arm64","x64"]){
      const {ts,lanes}=await build(source,arch);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain(arch==="arm64"?"types.I32":"types.I64");
      expect(lanes).toContain("I32: new Type(51)");
      expect(lanes).toContain("I64: new Type(53)");
    }
    const renamed=source.replaceAll("builtin_functions","link_decls").replaceAll("register_functions_for_jit","link_math")
      .replaceAll("sin(","sine(").replaceAll("$arg_name","$key");
    const {ts}=await build(renamed);
    expect(ts).toContain("function link_math");
    expect(ts).toContain("sine(f: f64)->f64");
    for(const [from,to] of [
      ['extern "C"','extern "system"'],["symbol(name, val)","symbol(val, name)"],
      ["$name as *const u8","$name as *mut u8"],["c_void;","c_uint;"],
      ["fn sin(","fn cos("],["types::I32","types::I128"],["sin(f: f64)","sin(f: F64)"],
    ]){
      expect(source).toContain(from);
      await expect(build(source.replace(from,to)),from).rejects.toThrow();
    }
    await expect(build(source,"arm64",dirs.filter(dir=>dir!==meta))).rejects.toThrow();
    await Bun.write(constants,"pub const LANE_BASE:u16=0xffff;");
    await expect(build()).rejects.toThrow();
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60000);

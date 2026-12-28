import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {Json,impl,serde_deserialize_from_str} from "../output/rustc_target/src/json";
import {ParseResult,Str,TargetMetadata,Text} from "../output/rustc_target/src/json.api";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_target/src/json",file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("source macro registration, ABI display and integer range checks",()=>{
  expect([...impl.ToJson_for.keys()]).toEqual(["isize","i8","i16","i32","i64","usize","u8","u16","u32","u64"]);
  for(const [name,convert] of impl.ToJson_for){
    const signed=name.startsWith("i"),bits=BigInt(name.endsWith("size")?64:name.slice(1));
    const end=1n<<(bits-(signed?1n:0n)),min=signed?-end:0n;
    for(const n of [min,0n,end-1n])expect(convert(n).toString()).toBe(String(n));
    for(const n of [min-1n,end,0.5,Number.MAX_SAFE_INTEGER+1])expect(()=>convert(n)).toThrow();
  }
  if(false){
    // @ts-expect-error Rust has no conversion for u128 here
    impl.ToJson_for.get("u128");
    // @ts-expect-error mismatched Endian receiver
    impl.ToJson_forEndian({as_str(){return new Str("unknown")}});
    // @ts-expect-error tier stores an Option<u64>
    new TargetMetadata({description:null,tier:1,host_tools:null,std:null,standard_library_support:{supported:[],default:[]}});
  }
});
test("Rust scalar order, duplicate key display, option, arrays and clone",()=>{
  const o=impl.ToJson_forBTreeMap(["z","😀","\ue000","__proto__","z"].map((s,i)=>[new Text(s),new Str(String(i))]));
  expect(o.toString()).toBe('{"__proto__":"3","z":"4","\ue000":"2","😀":"1"}');
  expect(o.get("__proto__")!.toString()).toBe('"3"');
  expect(o.get(1)).toBeNull();
  const a=Json.Array([o,Json.Null]),b=impl.ToJson_forJson(a);
  expect(b.toString()).toBe(a.toString());
  expect(b.get(0)).not.toBe(o);
  expect(b.get(-1)).toBeNull();
  expect(()=>Json.String("\ud800")).toThrow();
  const v=new TargetMetadata({description:null,tier:0xffff_ffff_ffff_ffffn,host_tools:null,std:false,
    standard_library_support:{supported:[1,0],default:[]}});
  const j=impl.ToJson_forTargetMetadata(v);
  expect(j.get("description")!.toString()).toBe("null");
  expect(j.get("tier")!.toString()).toBe("18446744073709551615");
  expect(j.get("standard_library_support")!.toString()).toBe('{"default":[],"supported":["alloc","core"]}');
});
test("serde error conversion preserves deserialization order",()=>{
  let count=0;
  const parser=serde_deserialize_from_str({from_str(s:string){
    count++;
    return new ParseResult<number,string>(s==="ok"?{ok:true,value:42}:{ok:false,error:s});
  }});
  class D {
    declare Error:string;
    constructor(readonly s:string|null){}
    deserialize_string(){return this.s===null?{ok:false as const,error:"syntax"}:{ok:true as const,value:this.s}}
    custom(message:string){return "parse: "+message}
  }
  expect(parser.deserialize(new D(null))).toEqual({ok:false,error:"syntax"});
  expect(count).toBe(0);
  expect(parser.deserialize(new D("❌"))).toEqual({ok:false,error:"parse: ❌"});
  expect(parser.deserialize(new D("ok"))).toEqual({ok:true,value:42});
  expect(count).toBe(2);
});
test("merged JIT/native caller and projection entries",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-json-aot-"));
  try{
    for(const entry of [target,join(output,id+".api.ts")])
      expect(auditProbe(dir,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"json-value-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const command of [[process.execPath,caller],[native.probe]]){
      const p=Bun.spawnSync(command);
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString()).toBe("18446744073709551615 -7\ntrue \"A🦊\"\n\"A🦊\" \"A🦊\"\n[\"A🦊\"] [\"A🦊\"]\n[\"A🦊\",\"A🦊\"] \"A🦊\" null\n{\"A🦊\":\"A🦊\",\"k\":\"A🦊\"}\n{\"description\":\"😄\",\"host_tools\":false,\"standard_library_support\":{\"default\":[\"core\",\"alloc\",\"std\"],\"supported\":[\"core\",\"alloc\",\"std\"]},\"std\":true,\"tier\":3}\n\"little\" \"big\"\n\"C\"\n7n\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
// The registry fixture only supplies signatures inspected by moduleIndex.
// The generated production tree uses the locked dependency sources.
test("both host layouts, renamed macros and rejected unsupported trait bodies",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-json-traits-"));
  try{
    const deps:string[]=[];
    for(const [name,version,extra] of [["serde","1.0.229",'[dependencies]\nserde_core="1"'],
      ["serde_core","1.0.229",""],["serde_json","1.0.157",""]]){
      const path=join(work,name+"-"+version);
      await Bun.write(join(path,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"\n'+extra+'\n');
      deps.push(path);
    }
    const [serde,core,json]=deps;
    await Bun.write(join(serde,"src/lib.rs"),"pub use serde_core::de::{Deserialize,Deserializer};pub use serde_core::de;");
    await Bun.write(join(core,"src/lib.rs"),"pub mod de;");
    await Bun.write(join(core,"src/de/mod.rs"),`
      pub trait Deserialize<'de>{}
      pub trait Deserializer<'de>{fn deserialize_string<V>(self,visitor:V)->Result<V::Value,Self::Error>;}
      pub trait Error{fn custom<T>(msg:T)->Self;}mod impls;
    `);
    await Bun.write(join(core,"src/de/impls.rs"),`
      impl<'de> Deserialize<'de> for String{
        fn deserialize<D>(deserializer:D)->Result<Self,D::Error>{deserializer.deserialize_string(StringVisitor)}
      }
    `);
    await Bun.write(join(json,"src/lib.rs"),`
      pub mod value;pub mod map;mod number;mod macros;
      pub use value::Value;pub use map::Map;pub use number::Number;
    `);
    await Bun.write(join(json,"src/value.rs"),"pub enum Value{Null,Bool(bool),Number(Number),String(String),Array(Vec<Value>),Object(Map<String,Value>),}");
    await Bun.write(join(json,"src/number.rs"),"pub struct Number{} impl_from_unsigned!(u8,u16,u32,u64,usize);impl_from_signed!(i8,i16,i32,i64,isize);");
    await Bun.write(join(json,"src/map.rs"),`
      type MapImpl<K,V>=BTreeMap<K,V>;pub struct Map<K,V>{}
      impl Map<String,Value>{pub fn insert(&mut self,k:String,v:Value)->Option<Value>{}}
    `);
    await Bun.write(join(json,"src/macros.rs"),"#[macro_export] macro_rules! json{($($json:tt)+)=>{$crate::json_internal!($($json)+)};}");
    const abi="rustc_abi/src/canon_abi",path=join(compiler,abi+".rs"),code=read(join(output,abi+".ts"));
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",deps,undefined,undefined,undefined,targets);
      const to=db.target(file);
      const render=(s:string)=>translate(s,to,db.resolver(file,to,f=>f===path?code:undefined,true));
      const ts=render(source);
      expect(read(target)).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(render(source.replaceAll("to_json_impl_num","ints").replace("isize, i8","i8, isize"))).toContain('ints("i8","isize"');
      expect(render(source.replaceAll("serde_deserialize_from_str","decode"))).toContain("function decode<T>");
      if(arch==="x64")continue;
      for(const [a,b] of [["i32, i64","i32, i128"],["i32, i64","i32, i32"],["self.0.","self.1."],
        ["self.tier","self.other"],["serde::de::Error::custom","other"],["self.as_str()","self.as_u32()"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b)),a).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {StableHasher} from "../src/host-stable-hash";
import {DedupHashEncoder,Encoder,SpanEncoder} from "../output/rustc_errors/src/dedup_hash";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const path="rustc_errors/src/dedup_hash",file=join(compiler,path+".rs"),target=join(output,path+".ts");
const read=(p:string)=>readFileSync(p,"utf8");

test("derive Hash forwarding slots from the two trait definitions and the local macro",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"dedup-hash-"));
  try{
    const h=join(dir,"rustc-stable-hash");
    await Bun.write(join(h,"Cargo.toml"),'[package]\nname="rustc-stable-hash"\nversion="0.1.2"\nedition="2021"');
    await Bun.write(join(h,"src/lib.rs"),`mod stable_hasher;
      pub mod hashers {pub type StableSipHasher128=super::StableHasher<SipHasher128>;}
      pub use hashers::StableSipHasher128;`);
    await Bun.write(join(h,"src/stable_hasher.rs"),`impl<H> StableHasher<H>{
      fn write_usize(&mut self,i:usize){self.state.short_write((i as u64).to_le_bytes());}
      fn write(&mut self,bytes:&[u8]){self.state.write(bytes);}
      fn write_isize(&mut self,i:isize){
        let value=i as u64;
        fn hash_value<H>(state:&mut H,value:u64){
            state.write_u8(0xFF);state.short_write(value.to_le_bytes());
        }
        if value<0xFF{self.state.write_u8(value as u8);}else{hash_value(&mut self.state,value);}
      }
    }`);
    const rs=read(file);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",[h]);
      const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
      const gen=(text:string)=>translate(text,target,resolver),code=gen(rs);
      expect(read(target)).toEndWith(code);
      expect(similarity(rs,code)).toBeGreaterThanOrEqual(.6);
      for(const line of rs.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
      const renamed=gen(rs.replaceAll("DedupHashEncoder","記錄器").replaceAll("encoder_methods","轉送"));
      expect(renamed).toContain("class 記錄器");
      expect(renamed).toContain("轉送.span(");
      for(const [before,after] of [
        ["emit_u64(u64);","emit_u64(i64);"],["emit_i16(i16);",""],
        ["encode_def_id(DefId);","encode_def_id(DefId); encode_def_id(DefId);"],
        ["with_parent(None)","with_parent(Some(id))"],["value.hash(","other.hash("],
        ["std::hash","crate::hash"],["$name:ident","$name:path"],["&mut self.0","&mut self.1"]
      ]){
        expect(rs).toContain(before);
        expect(()=>gen(rs.replace(before,after))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

const words={from(p:[bigint,bigint]){return p;}};
function digest(run:(s:DedupHashEncoder)=>void){
  const h=StableHasher.new();run(new DedupHashEncoder(h));return h.finish(words);
}
test("primitive widths, byte length prefix and compact signed pointer boundary",()=>{
  const text=Buffer.from("哈希🦀"),h=StableHasher.new();
  h.write(Uint8Array.of(254,255,255,0,0,0,0,0,0,0));
  h.write(new Uint8Array(9).fill(255));
  h.write(Uint8Array.of(0xff,0x7f,0,0,0,0x80));
  h.write(new Uint8Array(16).fill(255));
  h.write_usize(text.length);
  h.write(text);
  expect(digest(s=>{
    Encoder.emit_isize(s,254);
    Encoder.emit_isize(s,255);
    Encoder.emit_isize(s,-1n);
    Encoder.emit_i16(s,32767);
    Encoder.emit_i32(s,-2147483648);
    Encoder.emit_u128(s,(1n<<128n)-1n);
    Encoder.emit_raw_bytes(s,text);
  })).toEqual(h.finish(words));
  expect(()=>digest(s=>Encoder.emit_u8(s,256))).toThrow();
  expect(()=>digest(s=>Encoder.emit_i128(s,1n<<127n))).toThrow();
  expect(()=>digest(s=>Encoder.emit_usize(s,Number.MAX_SAFE_INTEGER+1))).toThrow();
});

test("only the parent field is erased in the borrowed span",()=>{
  class Position{
    constructor(readonly lo:number,readonly context:number,readonly parent:number|null){}
    with_parent(parent:null){return new Position(this.lo,this.context,parent);}
    hash(h:StableHasher){h.write_usize(this.lo);h.write_usize(this.context);if(this.parent!==null)h.write_usize(this.parent);}
  }
  const run=(p:Position)=>digest(s=>SpanEncoder.encode_span(s,p));
  const first=new Position(2,3,7);
  expect(run(first)).toEqual(run(new Position(2,3,null)));
  expect(run(first)).not.toEqual(run(new Position(2,4,7)));
  expect(first.parent).toBe(7);
});

test("all forwarding slots run in one native program",()=>{
  const dir=mkdtempSync(join(tmpdir(),"dedup-native-"));
  try{
    for(const suffix of [".ts",".api.ts"])expect(auditProbe(dir,join(output,path+suffix)).causes).toBe(0);
    const caller="tests/dedup-hash-aot.ts";
    const {causes,probe,log}=buildProbe(dir,caller);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,caller],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:root});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim()).toBe("18220049156752431750n 4346291701880974129n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

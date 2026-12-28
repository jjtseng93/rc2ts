import {tableInput} from "./table-input";
import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {Hash64,DefIndex} from "../output/rustc_hir_id/src/def_path_hash_map.api";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
import {DefPathHashMapRef as Ref} from "../output/rustc_metadata/src/rmeta/def_path_hash_map";
import {BorrowedOption,type LocalDefId,WordMap} from "../output/rustc_metadata/src/rmeta/def_path_hash_map.api";
import {Stream,sample} from "./table-metadata-aot";

const id="rustc_metadata/src/rmeta/def_path_hash_map",file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);
test("ordered serialisation, borrowed decoding and index remapping",()=>{
  const {map,input}=sample(),s=new Stream(),t=new Stream();
  const before=map.before_parallel_alloc,original=before.raw_bytes().slice();
  const other=sample();
  const hashes=[2n**64n-1n,2n**64n-2n,2n**53n,2n**53n+1n];
  for(const [j,hash] of hashes.entries()){
    const id=DefIndex.from_u32(j+500);
    map.after_parallel_alloc.expect("").insert(Hash64.new(hash),{local_def_index:id});
  }
  const pairs=map.after_parallel_alloc.expect("").iter().collect().data;
  for(const {hash,id} of pairs.slice().reverse())other.map.after_parallel_alloc.expect("").insert(hash,id);
  Ref.encode(input,s);
  Ref.encode(other.input,t);
  expect(s.data).toEqual(t.data);
  expect(before.raw_bytes()).toEqual(original);
  expect(before.get(Hash64.new(44n))).toBeUndefined();
  expect(s.size).toBe(1712);
  const decoded=Ref.decode(s);
  expect(s.position()).toBe(3+s.size);
  if(decoded.tag!=="OwnedFromMetadata")throw Error("unexpected variant");
  const bytes=decoded.owned.owner.borrow();
  expect(bytes.buffer).toBe(s.data.buffer);
  expect(bytes.byteOffset).toBe(s.data.byteOffset+3);
  expect(bytes.length).toBe(s.size);
  expect([...bytes.slice(0,9)]).toEqual([79,68,72,84,1,8,4,32,68]);
  const lookup=(k:bigint)=>Ref.def_path_hash_to_def_index(decoded,{local_hash:()=>Hash64.new(k)});
  for(let i=0;i<64;i++)expect(lookup(BigInt(i))).toBe(DefIndex.from_u32(i<32?i:i+4));
  for(const [j,hash] of hashes.entries())expect(lookup(hash)).toBe(DefIndex.from_u32(j+504));
  expect(lookup(2n**63n)).toBeNull();
  expect(()=>Ref.encode(decoded,t)).toThrow("only exists for deserialization");
  expect(()=>Ref.def_path_hash_to_def_index(input,{local_hash:()=>Hash64.new(1n)})).toThrow("only exists for serialization");
  map.after_parallel_alloc=new BorrowedOption<WordMap<Hash64,LocalDefId>>(null);
  expect(()=>Ref.encode(input,t)).toThrow("must be set");
  if(false){
    // @ts-expect-error the table owned by the compiler cannot be used for a decoded lookup
    const invalid:Ref<unknown>={tag:"OwnedFromMetadata",owned:before};
    // @ts-expect-error the caller must supply a branded DefIndex
    map.after_parallel_alloc.expect("").insert(Hash64.new(0n),{local_def_index:1});
  }
});
test("bad headers, sizes, mirror bytes and slice bounds",()=>{
  const {input}=sample();
  for(const p of [0,6,7,12,17,24,27,-1]){
    const s=new Stream();Ref.encode(input,s);
    s.data[s.pos+(p<0?s.size+p:p)]^=1;
    expect(()=>Ref.decode(s)).toThrow("decode error:");
    expect(s.pos).toBe(s.size+3);
  }
  const t=new Stream();Ref.encode(input,t);t.size+=3;
  expect(()=>Ref.decode(t)).toThrow("invalid byte range");
  expect(t.pos).toBe(3);
});
test("generated codecs and a merged caller are native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-table-aot-"));
  try{
    for(const entry of [target,join(output,id+".api.ts")])expect(auditProbe(dir,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"table-metadata-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const command of [[process.execPath,caller],[native.probe]]){
      const p=Bun.spawnSync(command);
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString()).toBe("7\n61\nnull\n1715\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
test("check providers, enum variants, methods and stream order",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-table-"));
  try{
    const {dep}=await tableInput(work);
    const codec=join(compiler,"rustc_hir_id/src/def_path_hash_map.rs");
    const generated=read(join(output,"rustc_hir_id/src/def_path_hash_map.ts"));
    const word=join(compiler,"rustc_hashes/src/lib.rs"),hash=read(join(output,"rustc_hashes/src/lib.ts"));
    function renderer(arch:string,provider:string){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),undefined,[dep]),to=db.target(file);
      const r=db.resolver(file,to,f=>f===word?hash:f===codec?provider:undefined,true);
      return (s:string)=>translate(s,to,r);
    }
    for(const arch of ["arm64","x64"]){
      const render=renderer(arch,generated),ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(target)).toEndWith(ts);
      expect(render(source.replaceAll("DefPathHashMapRef","ByHash").replaceAll("OwnedFromMetadata","OnDisk")
        .replace("decode error","解碼失敗🧭"))).toContain("解碼失敗🧭");
      if(arch==="x64")continue;
      for(const [a,b] of [["local_hash()","stable_crate_id()"],["sort_by_key","sort_unstable_by_key"],
        ["pos + len","len"],["d.read_raw_bytes(len)","d.position()"],["map_index","other_index"],["OwnedSlice","Slab"]]){
        expect(source.replace(a,b)).not.toBe(source);
        expect(()=>render(source.replace(a,b))).toThrow();
      }
    }
    expect(()=>renderer("arm64",generated.replace("Key:Hash64","Key:u64"))(source)).toThrow();
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

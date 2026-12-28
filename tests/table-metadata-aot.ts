import {DefPathHashMapRef as Ref} from "../output/rustc_metadata/src/rmeta/def_path_hash_map";
import {BorrowedOption,WordMap,type LocalDefId} from "../output/rustc_metadata/src/rmeta/def_path_hash_map.api";
import {Config} from "../output/rustc_hir_id/src/def_path_hash_map";
import {Hash64,DefIndex,odht} from "../output/rustc_hir_id/src/def_path_hash_map.api";

export class Slice {
  constructor(public data:Uint8Array){}
  borrow(){return this.data}
  clone(){return new Slice(this.data)}
  slice(f:(data:Uint8Array)=>Uint8Array){return new Slice(f(this.data))}
}
export class Stream {
  readonly local_defs_remapping=this;
  data=new Uint8Array(0);
  pos=3;
  size=0;
  emit_usize(n:number){this.size=Number(n)}
  emit_raw_bytes(bytes:Uint8Array){
    this.data=new Uint8Array(Number(bytes.length)+5);
    this.data.set(bytes,3);
  }
  map_index(i:DefIndex){return DefIndex.from_u32(i+4)}
  read_usize(){return this.size}
  position(){return this.pos}
  blob(){return this}
  bytes(){return new Slice(this.data)}
  read_raw_bytes(n:number){const start=this.pos;this.pos+=Number(n);return new Uint8Array(this.data.buffer,start,n)}
}
export function sample(){
  const table=new odht.HashTableOwned(new Config());
  const after=new WordMap<Hash64,LocalDefId>();
  for(let i=0;i<32;i++)table.insert(Hash64.new(BigInt(i)),DefIndex.from_u32(i));
  for(let i=63;i>=32;i--)after.insert(Hash64.new(BigInt(i)),{local_def_index:DefIndex.from_u32(i)});
  const map={before_parallel_alloc:table,after_parallel_alloc:new BorrowedOption(after)};
  const input:Ref<unknown>={tag:"BorrowedFromTcx",map};
  return {map,input};
}
if(import.meta.main){
  const {input}=sample(),s=new Stream();
  Ref.encode(input,s);
  const table=Ref.decode(s);
  for(const key of [7n,57n,83n])console.log(Ref.def_path_hash_to_def_index(table,{local_hash:()=>Hash64.new(key)}))
  console.log(s.position());
}

// Select the lazy reverse lookup and the concrete records that participate
// in its initialization. No other parts of graph serialization are implied.
import {basename} from "node:path";
import {print,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {reverseInputs} from "./reverse-index-inputs";
import {itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function text(row:string[]){
  const result=stringToken(row[0]);
  need(row.length===1&&result!==undefined,"reverse lookup literal");
  return result;
}
export function reverseIndex(ctx:RecordIndex,p:RecordScope,kinds:Set<string>,checked:boolean){
  const source=p.source();
  const rows=["SerializedDepGraph","LazyNodeIndex","LazyKindIndex","fingerprint_hash"]
    .map(k=>source.items.get(k)?.row??[]);
  read(rows[0],`#[derive(Default)]pub struct SerializedDepGraph{
    nodes:IndexVec<SerializedDepNodeIndex,DepNode>,
    value_fingerprints:IndexVec<SerializedDepNodeIndex,Fingerprint>,
    edge_list_indices:IndexVec<SerializedDepNodeIndex,EdgeHeader>,
    edge_list_data:Vec<u8>,reverse_index:LazyNodeIndex,
    live_node_count:usize,session_count:u64,profiler:Option<SelfProfilerRef>,
  }`);
  read(rows[1],`#[derive(Debug,Default)]struct LazyNodeIndex{
    nodes_by_kind:Vec<Option<SerializedDepNodeIndex>>,kinds:Vec<LazyKindIndex>,
  }`);
  read(rows[2],`#[derive(Debug,Default)]struct LazyKindIndex{
    start:u32,len:u32,map:OnceLock<HashTable<SerializedDepNodeIndex>>,
  }`);
  const hash=read(rows[3],`#[inline]fn fingerprint_hash(@fp:PackedFingerprint)->u64{
    BuildHasherDefault::<Unhasher>::default().hash_one(@fp)
  }`);
  distinct([hash.fp[0],"Unhasher","BuildHasherDefault"]);
  const build=source.implementations.find(i=>i.row[1]==="LazyKindIndex")?.row??[];
  const c=read(build,`impl LazyKindIndex{
    fn fingerprint_map(&self,@kind:DepKind,@nodes:&IndexSlice<SerializedDepNodeIndex,DepNode>,
        @by:&[Option<SerializedDepNodeIndex>],@profiler:&Option<SelfProfilerRef>,)->&HashTable<SerializedDepNodeIndex>{
      self.map.get_or_init(||{
        let @timer=@profiler.as_ref().map(|@p|@p.generic_activity(@@activity));
        let @range=(self.start as usize)..(self.start as usize+self.len as usize);
        let mut @map=HashTable::<SerializedDepNodeIndex>::with_capacity(self.len as usize);
        for &@idx in &@by[@range]{
          let @idx=@idx.expect(@@missing);
          let @node=@nodes[@idx];
          debug_assert_eq!(@node.kind,@kind);
          let @entry=@map.entry(
            fingerprint_hash(@node.key_fingerprint),
            |&@i|@nodes[@i].key_fingerprint==@node.key_fingerprint,
            |&@j|fingerprint_hash(@nodes[@j].key_fingerprint),
          );
          if matches!(&@entry,Entry::Occupied(_))&&@node.kind!=DepKind::@repeat{
            panic!(@@msg)
          }
          @entry.insert(@idx);
        }
        @map
      })
    }
  }`);
  const members=source.implementations.filter(i=>i.row[1]==="SerializedDepGraph"&&i.row.includes("node_to_index_opt"));
  need(members.length===1,"lookup receiver");
  const row=members[0].row;
  need(row[2]==="{","inherent lookup implementation");
  let lookup:string[]=[];
  for(let i=3;i<row.length-1;){
    const end=itemEnd(row,i);
    need(end>i,"lookup member");
    if(row.slice(i,end).includes("node_to_index_opt"))lookup=row.slice(i,end);
    i=end;
  }
  const d=read(lookup,`#[inline]pub fn node_to_index_opt(&self,@dep:&DepNode)->Option<SerializedDepNodeIndex>{
    let @kind=self.reverse_index.kinds.get(@dep.kind.as_usize())?;
    let @map=@kind.fingerprint_map(@dep.kind,&self.nodes,&self.reverse_index.nodes_by_kind,&self.profiler,);
    @map.find(fingerprint_hash(@dep.key_fingerprint),|&@i|{
      self.nodes[@i].key_fingerprint==@dep.key_fingerprint
    }).copied()
  }`);
  distinct([c.kind,c.nodes,c.by,c.profiler,c.timer,c.range,c.map,c.idx,c.node,c.entry,c.i]
    .map(x=>x[0]).concat("key","HashTable","DepKind","expect","panic","eq","debug_node","names","fingerprint_hash"));
  distinct([d.dep[0],d.kind[0],d.map[0],d.i[0],"self","None","eq","fingerprint_hash"]);
  const [prefix,rest,...extra]=text(c.msg).split("{"+c.kind[0]+":?}");
  const [mid,suffix,...tail]=rest?.split("{"+c.node[0]+":?}")??[];
  need(suffix!==undefined&&!extra.length&&!tail.length&&!/[{}]/.test(prefix+mid+suffix),"lookup diagnostic");
  kinds.add(c.repeat[0]);
  reverseInputs(ctx,p,kinds);
  const stem=basename(p.file,".rs");
  const ts=`import {OnceLock,HashTable,Option,None,IndexSlice,IndexVec,Vec,u32,u64,u8,usize,${checked?"debug_assert_eq,":""}panic,expect,Fingerprint,PackedFingerprint,Unhasher,BuildHasherDefault,DepNode,DepKind,SelfProfilerRef,SerializedDepNodeIndex,eq,names,debug_node,EdgeHeader,rangeSlice} from "./${stem}.api"

export class SerializedDepGraph {
    nodes:IndexVec<SerializedDepNodeIndex,DepNode>=[]
    value_fingerprints:IndexVec<SerializedDepNodeIndex,Fingerprint>=[]
    edge_list_indices:IndexVec<SerializedDepNodeIndex,EdgeHeader>=[]
    edge_list_data:Vec<u8>=[]
    reverse_index:LazyNodeIndex=new LazyNodeIndex()
    live_node_count:usize=0
    session_count:u64=0n
    profiler:Option<SelfProfilerRef>=None
}
class LazyNodeIndex {
    nodes_by_kind:Vec<Option<SerializedDepNodeIndex>>=[]
    kinds:Vec<LazyKindIndex>=[]
}
export class LazyKindIndex {
    start:u32=0
    len:u32=0
    map=new OnceLock<HashTable<SerializedDepNodeIndex>>()
    static default(){return new LazyKindIndex()}
`+print(c,`    fingerprint_map(@kind:DepKind,@nodes:IndexSlice<SerializedDepNodeIndex,DepNode>,@by:Option<SerializedDepNodeIndex>[],@profiler:Option<SelfProfilerRef>):HashTable<SerializedDepNodeIndex>{
        return this.map.get_or_init(()=>{
            let @timer=@profiler?.generic_activity(`)+JSON.stringify(text(c.activity))+print(c,`)
            try{
                let @range=rangeSlice(@by,this.start,this.start+this.len)
                let @map=HashTable.with_capacity<SerializedDepNodeIndex>(this.len)
                for(let key of @range){
                    let @idx=expect(key,`)+JSON.stringify(text(c.missing))+print(c,`)
                    let @node=@nodes[@idx|0]
                    ${checked?"debug_assert_eq(@node.kind,@kind)\n                    ":""}let @entry=@map.entry(fingerprint_hash(@node.key_fingerprint),
                        @i=>eq(@nodes[@i|0].key_fingerprint,@node.key_fingerprint),
                        @j=>fingerprint_hash(@nodes[@j|0].key_fingerprint))
                    if(@entry.occupied && @node.kind!==DepKind.@repeat){
                        panic(`)+JSON.stringify(prefix)+print(c,"+names.at(@kind)!+")+JSON.stringify(mid)+print(c,"+debug_node(@node)")+
                        (suffix?"+"+JSON.stringify(suffix):"")+print(c,`)
                    }
                    @entry.insert(@idx)
                }
                return @map
            }finally{@timer?.drop()}
        })
    }
}
`)+print(hash,`export function fingerprint_hash(@fp:PackedFingerprint):u64{
    return BuildHasherDefault.default(Unhasher).hash_one(@fp)
}
`)+print(d,`export function node_to_index_opt(self:SerializedDepGraph,@dep:DepNode):Option<SerializedDepNodeIndex> {
    let @kind=self.reverse_index.kinds[@dep.kind]
    if(!@kind)return None
    let @map=@kind.fingerprint_map(@dep.kind,self.nodes,self.reverse_index.nodes_by_kind,self.profiler)
    return @map.find(fingerprint_hash(@dep.key_fingerprint),@i=>eq(self.nodes[@i|0].key_fingerprint,@dep.key_fingerprint))
}
`);
  const rust=[...rows,build,["impl","SerializedDepGraph","{",...lookup,"}"]].flat().join(" ");
  checkSimilarity(p.id+"::reverse",rust,ts);
  ctx.provide(p,"index",ts);
}

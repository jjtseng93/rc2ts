// A borrowed compiler map can only be serialized. Its metadata counterpart
// retains a slice of the decode buffer and can only be queried.
import {basename} from "node:path";
import {bind,print,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {metadataInputs} from "./table-metadata-inputs";
import {need} from "./traversal-model";

function message(row:string[],key?:string){
  const text=stringToken(row[0]);
  need(row.length===1&&text!==undefined,"expected literal diagnostic");
  if(!key)return JSON.stringify(text);
  const parts=text.split("{"+key+"}");
  need(parts.length===2&&parts.every(s=>!/[{}]/.test(s)),"single format argument");
  return JSON.stringify(parts[0])+" + "+key+(parts[1]?" + "+JSON.stringify(parts[1]):"");
}
function field(name:string,local:string){return name===local?name:name+":"+local}

export function tableMetadata(tokens:string[],index?:()=>RecordIndex){
  if(!index||!["from_raw_bytes_unchecked","from_raw_bytes","emit_raw_bytes","read_raw_bytes"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  const use=bind(imports,`use rustc_data_structures::owned_slice::OwnedSlice;
    use rustc_hir::def_path_hash_map::{Config as @alias,DefPathHashMap};
    use rustc_hir::definitions::DefPathToIndexMap;
    use rustc_serialize::{Decodable,Decoder,Encodable,Encoder};
    use rustc_span::def_id::{DefIndex,DefPathHash};
    use crate::rmeta::EncodeContext;
    use crate::rmeta::decoder::BlobDecodeContext;`);
  if(!use)return;
  need(items.length===4,"expected metadata enum and lookup, encoding and decoding");
  const [type,impl,write,load]=items;
  const a=read(type.body,`pub(crate) enum @ref<'@life>{
    @owned(odht::HashTable<@alias,OwnedSlice>),
    @borrowed(&'@life DefPathToIndexMap),
  }`,use);
  const b=read(impl.body,`impl @ref<'_>{
    #[inline]pub(crate) fn @lookup(&self,@hash:&DefPathHash,)->Option<DefIndex>{
      match self{
        @ref::@owned(@table)=>@table.get(&@hash.local_hash()),
        @ref::@borrowed(_)=>{panic!(@@borrowError)}
      }
    }
  }`,a);
  const c=read(write.body,`impl<'@tcx> Encodable<EncodeContext<'@tcx>> for @ref<'@tcx>{
    fn encode(&self,@e:&mut EncodeContext<'@tcx>){
      match *self {
        @ref::@borrowed(@map)=>{
          let mut @copy=unsafe{DefPathHashMap::from_raw_bytes_unchecked(@map.before_parallel_alloc.raw_bytes())};
          #[allow(rustc::potential_query_instability)]
          let mut @ids=@map.after_parallel_alloc.as_ref().expect(@@missing).iter().collect::<Vec<_>>();
          @ids.sort_by_key(|(@key,_)|*@key);
          for(@hash,@id) in @ids {
            @copy.insert(@hash,&@e.local_defs_remapping.map_index(@id.local_def_index));
          }
          let @bytes=@copy.raw_bytes();
          @e.emit_usize(@bytes.len());
          @e.emit_raw_bytes(@bytes);
        }
        @ref::@owned(..)=>{panic!(@@ownedError)}
      }
    }
  }`,a);
  const d=read(load.body,`impl<'@lt>Decodable<BlobDecodeContext<'@lt>> for @ref<'static>{
    fn decode(@d:&mut BlobDecodeContext<'@lt>)->@ref<'static>{
      let @len=@d.read_usize();
      let @pos=@d.position();
      let @o=@d.blob().bytes().clone().slice(|@blob|&@blob[@pos..@pos+@len]);
      let _=@d.read_raw_bytes(@len);
      let @map=odht::HashTable::from_raw_bytes(@o).unwrap_or_else(|@err|{panic!(@@decodeError);});
      @ref::@owned(@map)
    }
  }`,a);
  distinct([a.owned[0],a.borrowed[0]]);
  distinct([b.lookup[0],"encode","decode"]);
  distinct([b.hash[0],b.table[0],"self","panic"]);
  distinct([c.map,c.e,c.copy,c.ids,c.hash,c.id,c.bytes].map(t=>t[0]).concat("self","DefPathHashMap","panic"));
  distinct([d.d,d.len,d.pos,d.o,d.map,d.blob,d.err,a.alias].map(t=>t[0]).concat("odht","byteRange","panic"));
  const ctx=index(),s=ctx.scope;
  need(s.prelude("Vec")&&s.prelude("Option"),"metadata prelude");
  const {config,owner,mapping}=metadataInputs(ctx,a.alias[0]);
  const stem=basename(s.file,".rs");
  return [...header,`import type {OwnedSlice} from "${owner}"
import {Config as ${a.alias[0]}} from "${config}"
import type {DefPathToIndexMap} from "${mapping}"
import {DefPathHashMap,DefIndex,DefPathHash,EncodeContext,BlobDecodeContext,Option,panic,odht,byteRange} from "./${stem}.api"`,
    ...type.docs,...type.comments,print(a,`export type @ref<@life>=
    | {tag:"@owned",owned:odht.HashTable<@alias,OwnedSlice>}
    | {tag:"@borrowed",map:DefPathToIndexMap<@life>}

export namespace @ref {`),
    ...impl.docs,...impl.comments,print(b,`    export function @lookup<@life>(self:@ref<@life>,@hash:DefPathHash):Option<DefIndex>{
        switch(self.tag){
            case "@owned":return self.owned.get(@hash.local_hash())
            case "@borrowed":return panic(`)+message(b.borrowError)+`)
        }
    }`,
    ...write.docs,...write.comments,print(c,`    export function encode<@tcx>(self:@ref<@tcx>,@e:EncodeContext<@tcx>){
        switch(self.tag){
            case "@borrowed":{
                let @map=self.map
                let @copy=DefPathHashMap.from_raw_bytes_unchecked(@map.before_parallel_alloc.raw_bytes())
                let @ids=@map.after_parallel_alloc.as_ref().expect(`)+message(c.missing)+`).iter().collect()
                `+print(c,`@ids.sort_by_key(({${field("hash",c.key[0])}})=>@key.inner)
                for(let {${field("hash",c.hash[0])},${field("id",c.id[0])}} of @ids.data){
                    @copy.insert(@hash,@e.local_defs_remapping.map_index(@id.local_def_index))
                }
                let @bytes=@copy.raw_bytes()
                @e.emit_usize(@bytes.length)
                @e.emit_raw_bytes(@bytes)
                break
            }
            case "@owned":panic(`)+message(c.ownedError)+`)
        }
    }`,
    ...load.docs,...load.comments,print(d,`    export function decode(@d:BlobDecodeContext):@ref<"static">{
        let @len=@d.read_usize()
        let @pos=@d.position()
        let @o=@d.blob().bytes().clone().slice(@blob=>byteRange(@blob,@pos,@pos+@len))
        @d.read_raw_bytes(@len)
        let @map=odht.HashTable.from_raw_bytes(new @alias(),@o).unwrap_or_else(@err=>{
            return panic(`)+message(d.decodeError,d.err[0])+print(d,`)
        })
        return {tag:"@owned",owned:@map}
    }
}`),...footer,""].join("\n");
}

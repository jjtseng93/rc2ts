// Expose only the records and methods reached by the DefKey computation.
// The enum order is significant: its discriminant contributes to the hash.
import {basename} from "node:path";
import {inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {stableHashBackend} from "./hash-encoder";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {hashInput,keyInput} from "./path-identity-inputs";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function record(s:RecordScope,key:string){
  const d=s.source().items.get(key);
  need(d&&d.vis==="pub","missing public path record "+key);
  return d.row;
}
function inherent(s:RecordScope,key:string){
  const impls=s.source().implementations.filter(d=>d.row.slice(0,3).join(" ")==="impl "+key+" {");
  need(impls.length===1,"expected one path implementation "+key);
  return impls[0].row;
}
function method(s:RecordScope,key:string,name:string){
  const impl=inherent(s,key);
  const list=[...members(impl,2)].filter(d=>d.row[d.start]==="fn"&&d.row[d.start+1]===name);
  need(list.length===1&&!list[0].attrs.length,"unverified path method "+key+"::"+name);
  return list[0].row;
}

function pathMethods(ids:RecordScope){
  const name=basename(ids.file,".rs"),pieces:Row=[];
  for(const [key,head,body] of [
    ["DefPathHash","pub struct DefPathHash(pub Fingerprint);",`impl DefPathHash{
        #[inline]pub fn stable_crate_id(&self)->StableCrateId{StableCrateId(self.0.split().0)}
        #[inline]pub fn local_hash(&self)->Hash64{self.0.split().1}
        #[inline]pub fn new(stable_crate_id:StableCrateId,local_hash:Hash64)->DefPathHash{
            DefPathHash(Fingerprint::new(stable_crate_id.0,local_hash))
        }
    }`],
    ["StableCrateId","pub struct StableCrateId(pub(crate) Hash64);",`impl StableCrateId{
        pub fn new(crate_name:Symbol,is_exe:bool,mut metadata:Vec<String>,cfg_version:&'static str,)->StableCrateId{
            let mut hasher=StableHasher::new();
            crate_name.as_str().hash(&mut hasher);
            metadata.sort();
            metadata.dedup();
            hasher.write(b"metadata");
            for s in &metadata{
                hasher.write_usize(s.len());
                hasher.write(s.as_bytes());
            }
            hasher.write(if is_exe{b"exe"}else{b"lib"});
            if let Some(val)=std::env::var_os("RUSTC_FORCE_RUSTC_VERSION"){
                hasher.write(val.to_string_lossy().into_owned().as_bytes())
            }else{
                hasher.write(cfg_version.as_bytes())
            }
            StableCrateId(hasher.finish())
        }
        #[inline]pub fn as_hash(self)->Hash64{self.0}
        #[inline]pub fn as_u64(self)->u64{self.0.as_u64()}
    }`]
  ]){
    const d=record(ids,key),impl=inherent(ids,key);
    signature(ids,head);
    read(impl,body);
    pieces.push(...d,...impl);
  }
  const ts=`import {Fingerprint,Hash64,StableHasher,Symbol,Vec,str,bytes,cmp,dedup,std,u64} from "./${name}.hash"

export class DefPathHash{
    constructor(readonly value:Fingerprint){}
    stable_crate_id():StableCrateId{
        return new StableCrateId(Fingerprint.split(this.value)[0])
    }
    local_hash():Hash64{
        return Fingerprint.split(this.value)[1]
    }
    static new(stable_crate_id:StableCrateId,local_hash:Hash64):DefPathHash{
        return new DefPathHash(Fingerprint.new(stable_crate_id.value,local_hash))
    }
}
export class StableCrateId{
    constructor(readonly value:Hash64){}
    static new(
        crate_name:Symbol,
        is_exe:boolean,
        metadata:Vec<string>,
        cfg_version:str,
    ):StableCrateId{
        let hasher=StableHasher.new();
        str(Symbol.as_str(crate_name)).hash(hasher);
        metadata.sort(cmp);
        metadata=dedup(metadata);

        hasher.write(bytes("metadata"));
        for(let s of metadata){
            hasher.write_usize(s.len());
            hasher.write(s.as_bytes());
        }
        hasher.write(is_exe?bytes("exe"):bytes("lib"));
        let val=std.env.var_os("RUSTC_FORCE_RUSTC_VERSION")
        if(val!==null){
            hasher.write(val.to_string_lossy().into_owned().as_bytes())
        }else{
            hasher.write(str(cfg_version).as_bytes())
        }
        return new StableCrateId(hasher.finish())
    }

    as_hash():Hash64{
        return this.value
    }
    as_u64():u64{
        return Hash64.as_u64(this.value)
    }
}
`;
  checkSimilarity(ids.id+" path IDs",pieces.join(" "),ts);
  return ts;
}

function keyMethods(s:RecordScope){
  const name=basename(s.file,".rs");
  const key=record(s,"DefKey"),item=record(s,"DisambiguatedDefPathData"),data=record(s,"DefPathData");
  const compute=method(s,"DefKey","compute_stable_hash"),symbol=method(s,"DefPathData","hashed_symbol");
  signature(s,"pub struct DefKey{pub parent:Option<DefIndex>,pub disambiguated_data:DisambiguatedDefPathData,}");
  signature(s,"pub struct DisambiguatedDefPathData{pub data:DefPathData,pub disambiguator:u32,}");
  read(compute,`pub(crate)fn compute_stable_hash(&self,parent:DefPathHash)->DefPathHash{let mut hasher = StableHasher::new();
    parent.local_hash().hash(&mut hasher);
    let DisambiguatedDefPathData{ref data,disambiguator}= self.disambiguated_data;
    std::mem::discriminant(data).hash(&mut hasher);
    if let Some(name)= data.hashed_symbol(){name.as_str().hash(&mut hasher);
    }disambiguator.hash(&mut hasher);
    let local_hash = hasher.finish();
    DefPathHash::new(parent.stable_crate_id(),local_hash)}`);
  const patterns=read(symbol,`fn hashed_symbol(&self)->Option<Symbol>{
    use self::DefPathData::*;
    match *self{@@@named=>Some(@value),@@@units=>None,}
  }`);
  const variants=read(data.slice(data.indexOf("pub")),"pub enum DefPathData @@body");
  const cases=new Map<string,boolean>(),entries:Row=[];
  for(const row of parts(inside(variants.body))){
    const id=typeName(row[0]),payload=row.length>1;
    read(row,payload?"@id(Symbol)":"@id",{id:[id]});
    need(!cases.has(id)&&id!=="__proto__","duplicate variant");
    entries.push("    "+id+":"+(payload?"named("+cases.size+")":cases.size)+",");
    cases.set(id,payload);
  }
  const kinds=[...cases.keys()];
  function alternatives(row:Row,payload:boolean){
    const names:Row=[];
    for(let i=0;i<row.length;){
      const id=row[i++];
      need(cases.get(id)===payload,"mismatched path variant "+id);
      cases.delete(id);
      if(payload)need(row[i++]==="("&&row[i++]===patterns.value[0]&&row[i++]===")","symbol binding");
      names.push(id);
      if(i<row.length)need(row[i++]==="|"&&i<row.length,"path alternatives");
    }
    return names;
  }
  const named=alternatives(patterns.named,true),units=alternatives(patterns.units,false);
  need(!cases.size,"incomplete path match");
  const ts=`import {Option,DefIndex,StableHasher,DefPathHash,Symbol,u32,Some,None,std,str,Variant,match,named} from "./${name}.hash"

export type DefKey={
    parent:Option<DefIndex>,
    disambiguated_data:DisambiguatedDefPathData,
}
export const DefKey={
    compute_stable_hash(self:DefKey,parent:DefPathHash):DefPathHash{
        let hasher=StableHasher.new();
        hasher.hash(parent.local_hash());
        let {data,disambiguator}=self.disambiguated_data;
        std.mem.discriminant(data).hash(hasher);
        let name=hashed_symbol(data)
        if(name!==None){
            str(name).hash(hasher);
        }
        u32(disambiguator).hash(hasher);
        let local_hash=hasher.finish();
        return DefPathHash.new(parent.stable_crate_id(),local_hash)
    }
}
export type DisambiguatedDefPathData={
    data:DefPathData,
    disambiguator:u32,
}
export const DefPathData={
${entries.join("\n")}
} as const
export type DefPathData=Variant<typeof DefPathData>
function hashed_symbol(self:DefPathData):Option<Symbol>{
    return match(self,
        ${JSON.stringify(named)},name=>Some(name),
        ${JSON.stringify(units)},()=>None)
}
`;
  const source=[...key,"impl","DefKey","{",...compute,"}",...item,...data,"impl","DefPathData","{",...symbol,"}"];
  checkSimilarity(s.id+" path components",source.join(" "),ts);
  return {kinds,units,ts};
}

export function pathIdentity(ctx:RecordIndex,compat:string){
  const s=ctx.scope;
  const ids=definition(s,"DefPathHash","struct","rustc_span::def_id");
  definition(s,"StableCrateId","struct",ids.id);
  const defs=definition(s,"DefKey","struct","rustc_hir_id::definitions");
  definition(s,"DisambiguatedDefPathData","struct",defs.id);
  definition(s,"DefPathData","enum",defs.id);
  const fp=definition(ids,"Fingerprint","struct","rustc_data_structures::fingerprint");
  const hash=definition(s,"Hash64","struct","rustc_hashes");
  const symbol=definition(s,"Symbol","struct","rustc_span::symbol");
  for(const owner of [defs,ids]){
    stableHashBackend(owner);
    need(owner.find(["Hash"])?.external==="core::hash::Hash"&&owner.find(["Symbol"])?.owner===symbol&&
      owner.find(["Hash64"])?.owner===hash,"stable path hash inputs");
  }
  need(defs.find(["DefIndex"])?.owner===ids&&defs.find(["DefPathHash"])?.owner===ids,"path parent types");
  signature(hash,"pub struct Hash64{inner:u64,}");
  signature(fp,"pub struct Fingerprint(u64,u64);");
  signature(symbol,"pub fn intern(str:&str)->Self{with_session_globals(|session_globals|session_globals.symbol_interner.intern_str(str))}");
  const h=ctx.load(hash),p=ctx.load(fp);
  need(h?.includes("impl.FromStableHash_forHash64 =")&&h.includes("as_u64(self)")&&
    p?.includes("export const Fingerprint")&&p.includes("split(self)"),"missing hash operations");
  const base=pathMethods(ids),d=keyMethods(defs),values=ctx.link(hash);
  const host=ctx.provide(ids,"hash",hashInput(values,ctx.link(fp),compat));
  const paths=ctx.provide(ids,"paths",base);
  ctx.provide(defs,"hash",keyInput(host,paths,d.kinds,compat));
  const keys=ctx.provide(defs,"paths",d.ts);
  return {paths,host,keys,units:d.units,hash:values};
}

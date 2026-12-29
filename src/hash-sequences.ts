// The table is only a typed bridge for associated calls. Score the
// interdependent StableHash implementations together at their source.
import {basename} from "node:path";
import {signature} from "./lint-handler";
import {requireShape,type Capture} from "./record-repetitions";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function hashPrimitive(owner:RecordScope,width:string){
  const {tokens,macros}=owner.source();
  const method="write_"+width;
  const at=tokens.findIndex((x,i)=>x==="!"&&tokens[i+1]==="("&&tokens[i+2]===width&&tokens[i+3]===","&&
    tokens[i+4]===method&&tokens[i+5]===")"&&tokens[i+6]===";");
  const m=macros.get(tokens[at-1]),a:Capture={};
  need(m&&tokens.indexOf(m[2])<at&&tokens.filter((t,i)=>t===m[2]&&tokens[i-2]==="macro_rules").length===1,
    "integer hash expansion");
  const body=`impl StableHash for $@ty{
    #[inline] fn stable_hash<Hcx>(&self,_:&mut Hcx,hasher:&mut StableHasher){hasher.$@method(*self);}
  }`;
  requireShape(m,`macro_rules! @name{($@ty:ty,$@method:ident)=>{${body}
    impl StableOrd for $@ty{
      const CAN_USE_UNSTABLE_SORT:bool=true;
      const THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED:()=();
    }
  };}`,a);
  need(a.ty!==a.method&&owner.primitive(width),"integer expansion slots");
  return body.replaceAll("$@ty",width).replaceAll("$@method",method);
}

export function hashSequences(ctx:RecordIndex,owner:RecordScope){
  const ctl="fn stable_hash_controls(&self)->StableHashControls;";
  signature(owner,"pub trait StableHashCtxt{fn stable_hash_span(&mut self,span:RawSpan,hasher:&mut StableHasher);"+
    "fn def_path_hash(&self,def_id:RawDefId)->Fingerprint;"+ctl+
    "fn assert_default_stable_hash_controls(&self,msg:&str);}");
  const trait="pub trait StableHash{fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher);}";
  signature(owner,trait);
  const controls="pub struct StableHashControls{pub hash_spans:bool,}";
  signature(owner,"#[derive(Clone, Copy, Hash, Eq, PartialEq, Debug)]"+controls);
  const methods=[
    `impl<T1, T2, T3> StableHash for (T1, T2, T3)
where
    T1: StableHash,
    T2: StableHash,
    T3: StableHash,
{
    fn stable_hash<Hcx: StableHashCtxt>(&self, hcx: &mut Hcx, hasher: &mut StableHasher) {
        let (ref _0, ref _1, ref _2) = *self;
        _0.stable_hash(hcx, hasher);
        _1.stable_hash(hcx, hasher);
        _2.stable_hash(hcx, hasher);
    }
}`,
    `impl<T: StableHash> StableHash for [T] {
    default fn stable_hash<Hcx: StableHashCtxt>(&self, hcx: &mut Hcx, hasher: &mut StableHasher) {
        self.len().stable_hash(hcx, hasher);
        for item in self {
            item.stable_hash(hcx, hasher);
        }
    }
}`,
    `impl StableHash for [u8] {
    fn stable_hash<Hcx: StableHashCtxt>(&self, hcx: &mut Hcx, hasher: &mut StableHasher) {
        self.len().stable_hash(hcx, hasher);
        hasher.write(self);
    }
}`,
    `impl StableHash for bool {
    #[inline]
    fn stable_hash<Hcx: StableHashCtxt>(&self, hcx: &mut Hcx, hasher: &mut StableHasher) {
        (if *self { 1u8 } else { 0u8 }).stable_hash(hcx, hasher);
    }
}`,
    `impl<T> StableHash for Option<T>
where
    T: StableHash,
{
    #[inline]
    fn stable_hash<Hcx: StableHashCtxt>(&self, hcx: &mut Hcx, hasher: &mut StableHasher) {
        if let Some(ref value) = *self {
            1u8.stable_hash(hcx, hasher);
            value.stable_hash(hcx, hasher);
        } else {
            0u8.stable_hash(hcx, hasher);
        }
    }
}`,
  ];
  for(const method of methods)signature(owner,method);
  const rust=["pub trait StableHashCtxt{"+ctl+"}",trait,hashPrimitive(owner,"u8"),hashPrimitive(owner,"usize"),
    ...methods,controls].join("\n");
  const stem="./"+basename(owner.file,".rs"),ops=stem+".ops",model=stem+".elements";
  const ts=`import {impl,StableHasher,bool,Triple,T} from "${ops}"
export interface StableHashCtxt{stable_hash_controls():StableHashControls}
export type StableHash={
    stable_hash<Hcx extends StableHashCtxt>(hcx:Hcx,hasher:StableHasher):void
}
function u8(self:number){
    return {stable_hash<Hcx>(_:Hcx,hasher:StableHasher){hasher.write_u8(self)}}
}
class usize{
    constructor(private n:number){}
    stable_hash<Hcx>(_:Hcx,hasher:StableHasher){hasher.write_usize(this.n)}
}


impl.StableHash_for_T1_T2_T3 = function stable_hash<Hcx extends StableHashCtxt>(self:Triple,hcx:Hcx,hasher:StableHasher){
        const [_0,_1,_2]=self
        _0.stable_hash(hcx,hasher)
        _1.stable_hash(hcx,hasher)
        _2.stable_hash(hcx,hasher)
    }
impl.StableHash_for_Ts = function stable_hash<Hcx extends StableHashCtxt>(self:readonly T[],hcx:Hcx,hasher:StableHasher){
        new usize(self.length).stable_hash(hcx,hasher)
        for(const item of self){
            item.stable_hash(hcx,hasher)
        }
    }
impl.StableHash_for_u8s = function stable_hash<Hcx extends StableHashCtxt>(self:Uint8Array,hcx:Hcx,hasher:StableHasher){
        new usize(self.length).stable_hash(hcx,hasher)
        hasher.write(self)
    }
impl.StableHash_for_bool = function stable_hash<Hcx extends StableHashCtxt>(self:bool,hcx:Hcx,hasher:StableHasher){
        u8(self?1:0).stable_hash(hcx,hasher)
    }
impl.StableHash_for_Option = function stable_hash<Hcx extends StableHashCtxt>(self:T|null,hcx:Hcx,hasher:StableHasher){
        const value=self
        if(value!==null){
            u8(1).stable_hash(hcx,hasher)
            value.stable_hash(hcx,hasher)
        }else{
            u8(0).stable_hash(hcx,hasher)
        }
    }
export interface StableHashControls{hash_spans:bool}
`;
  checkSimilarity(owner.file+"#StableHash",rust,ts);
  ctx.provide(owner,"ops",`import type { StableHash, StableHashCtxt } from "${model}";
import type { StableHasher } from "@rc2ts/hasher";
export type {StableHasher};
export type bool=boolean;
export type T=StableHash
type Method<T>=<Hcx extends StableHashCtxt>(self:T,hcx:Hcx,hasher:StableHasher)=>void;
export type Triple=readonly [T,T,T]
class Table{
    declare StableHash_for_Ts:Method<readonly StableHash[]>;
    declare StableHash_for_u8s:Method<Uint8Array>;
    declare StableHash_for_bool:Method<boolean>;
    declare StableHash_for_Option:Method<StableHash|null>;
    declare StableHash_for_T1_T2_T3:Method<Triple>;
}
export const impl=new Table()
`);
  ctx.provide(owner,"elements",ts);
  return {elements:ctx.relative(owner,"elements"),ops:ctx.relative(owner,"ops")};
}

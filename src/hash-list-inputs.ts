import {definition} from "./expansion-bridge";
import {stableHashBackend} from "./hash-encoder";
import {hashSequences} from "./hash-sequences";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function listHashInputs(ctx:RecordIndex){
  const s=ctx.scope;
  const fp=definition(s,"Fingerprint","struct","rustc_data_structures::fingerprint");
  const owner=definition(s,"StableHash","trait","rustc_data_structures::stable_hash");
  definition(s,"StableHashControls","struct",owner.id);
  definition(s,"StableHashCtxt","trait",owner.id);
  stableHashBackend(s);
  const trace=s.find(["trace"]),fx=s.find(["FxHashMap"]);
  need(trace?.kind==="macro"&&trace.name==="trace"&&trace.owner.id==="tracing::macros"&&
    fx?.kind==="type"&&fx.name==="FxHashMap"&&fx.owner.id==="rustc_hash","cache and tracing inputs");
  need(s.find(["RefCell"])?.owner.id==="core::cell"&&s.find(["ptr"])?.owner.id==="core","pointer and cell types");
  const tls=definition(s,"ty::tls::with_opt","fn","rustc_middle::ty::context::tls");
  const generic=definition(s,"ty::GenericArg","struct","rustc_middle::ty::generic_args");
  const raw=definition(s,"ty::list::RawList","struct","rustc_middle::ty::list");
  const allocation=definition(s,"mir::interpret::AllocId","struct","rustc_middle::mir::interpret");
  const pointer=definition(s,"mir::interpret::CtfeProvenance","struct",allocation.id+"::pointer");
  signature(generic,"pub fn kind(self)->GenericArgKind<'tcx>");
  signature(raw,"pub struct RawList<H,T>");
  signature(allocation,"pub struct AllocId(pub NonZero<u64>);");
  signature(allocation,"pub fn try_get_global_alloc(self,id:AllocId)->Option<GlobalAlloc<'tcx>>");
  signature(pointer,"pub fn into_parts(self)->(AllocId,bool,bool)");
  const word=ctx.load(fp);
  need(word?.includes("impl.FromStableHash_forFingerprint =")&&word.includes("impl.StableHash_forFingerprint ="),
    "translated fingerprint methods");
  need(ctx.load(tls)?.includes("with_opt<F, R>"),"translated optional TyCtxt");
  const sequences=hashSequences(ctx,owner);
  ctx.provide(s,"api",`import {tls as local} from "${ctx.relative(tls)}"
import {TyCtxt} from "${ctx.relative(tls,'inputs')}"
import {StableHasher} from "@rc2ts/hasher"
import {impl as fp,type Fingerprint as Words} from "${ctx.relative(fp)}"
import {StableHasherHash} from "${ctx.relative(fp,'api')}"
import {type StableHash as Trait,type StableHashControls,type StableHashCtxt} from "${sequences.elements}"
import {impl as sets} from "${sequences.ops}"
import "${sequences.elements}"
export {StableHasher,type StableHashCtxt,type StableHashControls}
export {trace} from "@rc2ts/flow"
export class Fingerprint{
    constructor(readonly words:Words){}
    static from(value:[bigint,bigint]){
        return new Fingerprint(fp.FromStableHash_forFingerprint.from(new StableHasherHash(value)))
    }
    stable_hash(cx:StableHashCtxt,h:StableHasher){
        fp.StableHash_forFingerprint.stable_hash(this.words,cx,h)
    }
}
type Key=readonly [object,StableHashControls]
export class FxHashMap<K extends Key,V extends object>{
    private spans=new WeakMap<object,V>()
    private plain=new WeakMap<object,V>()
    get(key:K){return (key[1].hash_spans?this.spans:this.plain).get(key[0])??null}
    insert(key:K,value:V){(key[1].hash_spans?this.spans:this.plain).set(key[0],value)}
}
export class RefCell<T>{
    constructor(private value:T){}
    static new<T>(v:T){return new RefCell(v)}
    with<U>(f:(a:RefCell<T>)=>U){return f(this)}
    borrow(){return this.value}
    borrow_mut(){return this.value}
}
export const ptr={from_ref(v:object){return {cast(){return v}}}}
export const Default={default(){return new FxHashMap<Key,Fingerprint>()}}
// One lazy static per Bun worker. The pointer key is weak and cache entries
// can only be inspected while the immutable list is still alive.
type Cache=RefCell<FxHashMap<Key,Fingerprint>>
let slot:Cache|null=null
export function thread_local(init:()=>Cache){return slot??=init()}

export namespace mir{
    export type AllocId=bigint
    export interface CtfeProvenance{into_parts():Parts}
}
export class Option{
    constructor(readonly value:Trait|null){}
    stable_hash(cx:StableHashCtxt,h:StableHasher){sets.StableHash_for_Option(this.value,cx,h)}
}
export class Parts{
    constructor(readonly id:mir.AllocId,readonly immutable:boolean,readonly shared_ref:boolean){}
    stable_hash(cx:StableHashCtxt,h:StableHasher){
        sets.StableHash_for_T1_T2_T3([new Element(this.id,null),new Element(null,this.immutable),new Element(null,this.shared_ref)],cx,h)
    }
}
// The tuple carries distinct trait dictionaries. Keep a uniform method on
// the elements while dispatching to the translated implementations.
class Element{
    constructor(readonly id:bigint|null,readonly flag:boolean|null){}
    stable_hash(cx:StableHashCtxt,h:StableHasher){
        if(this.id!==null)impl.StableHash_for_mir_interpret_AllocId(this.id,cx,h)
        else sets.StableHash_for_bool(this.flag!,cx,h)
    }
}
export abstract class AllocationContext extends TyCtxt<void>{abstract try_get_global_alloc(id:mir.AllocId):Option}
function context<T>(tcx:TyCtxt<T>|null){
    return {expect(message:string){
        if(!tcx)throw Error(message)
        if(!(tcx instanceof AllocationContext))throw Error("missing allocation provider")
        return tcx
    }}
}
export const ty={tls:local,context}
export class List<T extends Trait>{
    private constructor(private readonly values:readonly T[]|null,private readonly bytes:Uint8Array|null){}
    slice(){return this}
    stable_hash(cx:StableHashCtxt,h:StableHasher){
        if(this.bytes)sets.StableHash_for_u8s(this.bytes,cx,h)
        else sets.StableHash_for_Ts(this.values!,cx,h)
    }
    static new<T extends Trait>(values:readonly T[]){return new List<T>(values.slice(),null)}
    static bytes(bytes:Uint8Array){return new List<Trait>(null,new Uint8Array(bytes))}
}
export namespace ty{
    export type RawList=List<Trait>
    export interface GenericArg{kind():Trait}
}
type Method<T>=<C extends StableHashCtxt>(self:T,cx:C,h:StableHasher)=>void
class Impl{
    declare StableHash_for_ty_list_RawList:Method<List<Trait>>
    declare StableHash_for_ty_GenericArg:Method<ty.GenericArg>
    declare StableHash_for_mir_interpret_AllocId:Method<mir.AllocId>
    declare StableHash_for_mir_interpret_CtfeProvenance:Method<mir.CtfeProvenance>
}
export const impl=new Impl()
export {List as RawList,type Trait as StableHash}
`);
  return ctx.relative(s,"api");
}

import {dirname,relative,sep} from "node:path";
import {stringToken} from "./record-code";
import {read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {graphEdges} from "./graph-forwarding";
import {inlineSpans} from "./inline-spans";
import {signature} from "./lint-handler";
import {find} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

function options(s:RecordScope){
  const context=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  signature(context,"pub sess:&'tcx Session,");
  const session=find(context,"Session").owner;
  signature(session,"pub target:Target,");
  const target=definition(session,"Target","struct","rustc_target::spec");
  signature(target,"pub options:TargetOptions,");
  signature(target,"pub llvm_target:StaticCow<str>,");
  signature(target,"pub static_initializer_must_be_acyclic:bool=false,");
  return context;
}

export function checkImports(s:RecordScope,d:Directives,paths:string[]){
  const deps=new Set(["rustc_middle::mono::MonoItem","rustc_middle::ty::TyCtxt","crate::collector::UsageMap",...paths]);
  for(const u of d.uses)
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&deps.delete(u.path.join("::")),"unexpected graph dependency "+u.local);
  need(!deps.size,"missing graph dependencies");
  const items=definition(s,"MonoItem","enum","rustc_middle::mono");
  signature(items,"pub enum MonoItem<'tcx>{Fn(Instance<'tcx>),Static(DefId),GlobalAsm(ItemId),}");
  const usage=find(s,"UsageMap").owner;
  signature(usage,"pub used_map:UnordMap<MonoItem<'tcx>,Vec<MonoItem<'tcx>>>,");
  need(usage.find(["MonoItem"])?.owner===items,"graph item key");
  return options(s);
}

function cycleDiagnostic(ctx:RecordIndex,name:string){
  const s=ctx.scope;
  const b=s.find(["diagnostics",name]);
  need(b?.kind==="struct"&&b.owner.local&&b.owner.macro(["Diagnostic"])?.owner.id==="rustc_macros","diagnostic derive");
  const record=b.owner.source().items.get(name);
  need(record?.vis==="crate"&&record.attrs.length===3,"expected diagnostic");
  read(record.attrs[0],"derive(Diagnostic)");
  const message=read(record.attrs[1],"diag(@@message)").message[0];
  const note=read(record.attrs[2],"note(@@note)").note[0];
  const {label:[label]}=read(record.row.slice(record.start),`struct ${name}<'@lt>{
    #[primary_span]pub span:Span,#[label(@@label)]pub labels:Vec<Span>,
    pub head:&'@lt str,pub target:&'@lt str,
  }`);
  need([message,note,label].every(t=>t.startsWith('"')&&t.endsWith('"'))&&message.includes("{$head}")&&note.includes("{$target}"),"cycle message");
  const span=definition(b.owner,"Span","struct","rustc_span::span_encoding").parent?.();
  need(span,"span definition");
  return {message:JSON.stringify(stringToken(message)),note:JSON.stringify(stringToken(note)),label:JSON.stringify(stringToken(label)),lib:inlineSpans(ctx,span)};
}

// The key of the borrowed map is always Static. Fn and GlobalAsm are still
// distinct records carrying their original payloads in both input slices.
export function cycleInputs(ctx:RecordIndex,d:Directives,index:string,error:string){
  const s=ctx.scope;
  const context=checkImports(s,d,["rustc_data_structures::fx::FxIndexSet","rustc_data_structures::graph::scc::Sccs",
    "rustc_data_structures::graph::DirectedGraph","rustc_data_structures::graph::Successors",
    "rustc_data_structures::unord::UnordMap","rustc_hir::def_id::DefId","rustc_index::Idx","rustc_index::IndexVec",
    "rustc_index::newtype_index","crate::diagnostics"]);
  need(!d.modules.length&&["Vec","Some","None","From"].every(n=>s.prelude(n)),"graph prelude");
  const graph=definition(s,"DirectedGraph","trait","rustc_data_structures::graph");
  need(definition(s,"Successors","trait",graph.id)===graph&&graphEdges(graph).owner===find(s,"Idx").owner,"graph indices");
  const comp=definition(s,"Sccs","struct",graph.id+"::scc");
  const translated=ctx.load(comp);
  need(translated?.includes("export class Sccs<")&&translated.includes("static new<"),"missing SCC construction");
  const fx=definition(s,"FxIndexSet","type","rustc_data_structures::fx");
  signature(fx,"pub type FxIndexSet<V>=indexmap::IndexSet<V,FxBuildHasher>;");
  const map=definition(s,"UnordMap","struct","rustc_data_structures::unord");
  signature(map,"fn index(&self,key:&Q)->&V{&self.inner[key]}");
  const ids=definition(s,"DefId","struct","rustc_span::def_id");
  signature(ids,"pub index:DefIndex,");
  signature(ids,"pub krate:CrateNum,");
  definition(s,"IndexVec","struct","rustc_index::vec");
  const schema=s.privateIndex?.(["newtype_index"],["#","[","orderable","]","struct",index,"{","}"]);
  need(schema?.name===index&&schema.restricted,"component index");
  signature(context,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{self.sess.dcx()}");
  signature(find(context,"DiagCtxtHandle").owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed{");
  const ty=context.parent?.();
  signature(ty?.parent?.()?.child("queries"),"query def_span(def_id:DefId)->Span");
  signature(ty?.child("print")?.child("pretty"),"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String");
  const {message,note,label,lib}=cycleDiagnostic(ctx,error);
  // The graph iterates the borrowed MonoItem slice and its Vec references
  // separately. Their filter_map closures are pure and never mutate the
  // source. Only the latter produces the numeric Successors cursor.
  const scc=ctx.link(comp);
  const set=ctx.provide(fx,"set",`class Entry<T>{constructor(public key:T){}}
class Opt{
    constructor(private index:number|undefined){}
    map<T>(f:(v:number)=>T){return this.index===undefined?null:f(this.index)}
}
export class FxIndexSet<K>{
    private readonly keysByIndex=new Map<number,Entry<K>>()
    at(n:number){const x=this.keysByIndex.get(n);if(!(x instanceof Entry))throw RangeError();return x.key}
    private keys=new Map<K,number>()
    constructor(keys:readonly K[]){
        const a:K[]=[]
        for(const key of keys)if(!this.keys.has(key)){this.keys.set(key,a.length);a.push(key)}
        for(let i=0;i<a.length;i++)this.keysByIndex.set(i,new Entry(a.at(i)!))
    }
    len(){return this.keys.size}
    is_empty(){return !this.len()}
    get_index_of(value:K){return new Opt(this.keys.get(value))}
}
`,fx.id.replaceAll("::","/")+"/set");
  const input=relative(dirname(ctx.relative(graph)),ctx.relative(comp,"inputs")).split(sep).join("/");
  const traits=ctx.provide(graph,"traits",`import type * as Graph from "${input.startsWith(".")?input:"./"+input}"
export type DirectedGraph=Graph.DirectedGraph<number>
export type Successors=Graph.Successors
export function iter_nodes<T extends number>(g:{Node:T,num_nodes():number}){
    return Array.from({length:g.num_nodes()},(_,n)=>n as T)
}
`,graph.id.replaceAll("::","/")+"/traits");
  ctx.provide(s,"inputs",`import {Index as Idx,Iterator,usize} from "@rc2ts/collections"
import {Span} from "${lib}"
import {FxIndexSet} from "${set}"
export {Span,Idx,usize}
import {newtype_index as key} from "@rc2ts/collections"
export function newtype_index<T extends number>(){return key<T>(${schema.max})}
export {Some,None} from "@rc2ts/compat"
export type DefId=bigint
export class MonoItem {
    private constructor(readonly tag:"Static"|"Fn"|"GlobalAsm",readonly value:DefId|object){}
    get def_id(){if(typeof this.value!=="bigint")throw Error("not static");return this.value}
    match<T>(arms:{Static(id:DefId):T|null,_:null}){
        return this.tag==="Static"?arms.Static(this.def_id):arms._
    }
    static Static(id:DefId){return new MonoItem("Static",id)}
    static Fn(instance:object){return new MonoItem("Fn",instance)}
    static GlobalAsm(id:object){return new MonoItem("GlobalAsm",id)}
}
export function match<T>(x:MonoItem,arms:{Static(id:DefId):T|null,_:null}){
    return x.tag==="Static"?arms.Static(x.def_id):arms._
}
class Results<K>{
    constructor(private data:K[]){}
    collect(){return this.data}
}
class Mapped<K extends number|bigint>{
    constructor(private data:K[]){}
    collect(){return new FxIndexSet(this.data)}
}
class Iter<T>{
    constructor(private data:T[]){}
    map<R>(f:(x:T)=>R){return new Results(this.data.map(f))}
}
export class Items<T>{
    constructor(private records:T[]){}
    iter(){return this}
    filter_map<R extends number|bigint>(f:(v:T)=>R|null){
        const values:R[]=[]
        for(let v of this.records){let x=f(v);if(x!==null)values.push(x)}
        return new Mapped(values)
    }
}
export class Refs<T>{
    constructor(private values:T[]){}
    iter(){return this}
    filter_map<R extends number>(f:(v:T)=>R|null){
        const out:R[]=[]
        for(let v of this.values){let x=f(v);if(x!==null)out.push(x)}
        return new Iterator(out)
    }
}
export type Vec<T>=[T] extends [MonoItem]?Refs<T>:Values<T>
class Values<T>{
    at(n:number){return this.data.at(n)!}
    constructor(private data:T[]=[]){}
    static new<T>(){return new Values<T>()}
    len(){return this.data.length}
    iter(){return new Iter(this.data)}
    clone(){return new Values(this.data.slice())}
    push(value:T){this.data.push(value)}
    sort_by_key(k:(x:T)=>[number,number]){
        this.data.sort((a,b)=>{const x=k(a),y=k(b);return x[0]-y[0]||x[1]-y[1]})
    }
}
export const Vec=Values
export class IndexVec<I extends number,T>{
    at(n:number){return this.data.at(n)!}
    constructor(private data:T[]){}
    static from_elem_n<I extends number,T extends {clone():T}>(v:T,n:number){return new IndexVec<I,T>(Array.from({length:n},()=>v.clone()))}
    iter_mut(){return this}
    *filter(test:(x:T)=>boolean){for(let x of this.data)if(test(x))yield x}
}
export interface UnordMap<K,V>{get(key:K):V}
class Slot<T>{constructor(public item:T){}}
export class StaticUses<V> implements UnordMap<MonoItem,V>{
    private readonly values=new Map<DefId,Slot<V>>()
    insert(key:MonoItem,v:V){
        if(!(key instanceof MonoItem))throw TypeError()
        if(key.tag!=="Static")throw Error("non-static key")
        this.values.set(key.def_id,new Slot(v))
    }
    get(key:MonoItem){
        if(!(key instanceof MonoItem))throw TypeError()
        const v=this.values.get(key.def_id)
        if(!(v instanceof Slot))throw Error("missing key")
        return v.item
    }
}
export interface UsageMap {used_map:UnordMap<MonoItem,Vec<MonoItem>>}
type ErrorData={span:Span,labels:Span[],head:string,target:string}
export const diagnostics={
    ${error}(data:ErrorData){
        return {span:data.span,labels:data.labels,head:data.head,target:data.target,
            message:${message},note:${note},label:${label}}
    }
}
export interface TyCtxt{
    sess:{target:{llvm_target:string,options:{static_initializer_must_be_acyclic:boolean}}}
    def_span(d:DefId):Span
    def_path_str(d:DefId):string
    dcx():{emit_err(data:ErrorData & {message:string,note:string,label:string}):void}
}
`);
  return {set,traits,scc};
}

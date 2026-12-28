// Project the constructor API, not the hash algorithms that select and
// update shards. Keep Default's factory lazy: each arm requests a different
// number of independently allocated tables from the supplied constructor.
import {dirname,basename} from "node:path";
import {bind,print,read} from "./choice-head";
import {checkLock,includes} from "./clock-inputs";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import {decl,members} from "./receiver-types";
import {stringToken} from "./record-code";
import {recordDeclarations,type RecordIndex,type RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function modeApi(ctx:RecordIndex,s:RecordScope){
  const {tokens}=s.source();
  const at=tokens.findIndex((t,i)=>t==="mod"&&tokens[i+1]==="mode"&&tokens[i+2]==="{");
  need(at>=0&&s.primitive("u8")&&s.primitive("bool")&&["assert","panic","Err"].every(k=>s.prelude(k)),
    "unsupported inline thread mode");
  const mode=recordDeclarations(tokens.slice(at+3,groupEnd(tokens,at+2)-1));
  for(const id of ["AtomicU8","Ordering"]){
    const b=s.find(["std","sync","atomic",id]);
    need(b?.external==="core::sync::atomic::"+id,"unsupported "+id);
  }
  const aligned="pub struct CacheAligned<T>(pub T);";
  signature(s,"#[derive(Default)]#[repr(align(64))]"+aligned);
  signature(s,"pub use self::lock::{Lock,LockGuard,Mode};");
  const lock=binding(s,"Lock","struct");
  checkLock(lock);
  signature(lock.owner,"pub fn new(inner:T)->Self{let(mode,mode_union)=if mode::might_be_dyn_thread_safe(){");
  const imports="use std::sync::atomic::{AtomicU8,Ordering};";
  need(mode.uses.length===2&&includes(mode.tokens,imports)&&!mode.macros.size,"inline atomics");
  const fields=`
    const UNINITIALIZED:u8=0;
    const DYN_NOT_THREAD_SAFE:u8=1;
    const DYN_THREAD_SAFE:u8=2;
    static DYN_THREAD_SAFE_MODE:AtomicU8=AtomicU8::new(UNINITIALIZED);`;
  need(includes(mode.tokens,fields),"thread mode initial state");
  signature(s,"pub use self::mode::{FromDyn,check_dyn_thread_safe,is_dyn_thread_safe,set_dyn_thread_safe_mode,};");
  const get=mode.items.get("is_dyn_thread_safe"),set=mode.items.get("set_dyn_thread_safe_mode");
  need(get&&set,"thread mode functions");
  const a=read(get.row,`
    #[inline] pub fn is_dyn_thread_safe()->bool{
      match DYN_THREAD_SAFE_MODE.load(Ordering::Relaxed){
        DYN_NOT_THREAD_SAFE=>false,DYN_THREAD_SAFE=>true,_=>panic!(@@msg),
      }
    }`);
  const b=read(set.row,`
    pub fn set_dyn_thread_safe_mode(@mode:bool){
      let @set:u8=if @mode{DYN_THREAD_SAFE}else{DYN_NOT_THREAD_SAFE};
      let @was=DYN_THREAD_SAFE_MODE.compare_exchange(
         UNINITIALIZED,@set,Ordering::Relaxed,Ordering::Relaxed,
      );
      assert!(@was.is_ok()||@was==Err(@set));
    }`);
  const message=stringToken(a.msg[0]);
  need(message!==undefined&&!/[{}]/.test(message),"mode panic");
  const rust=["pub use self::lock::Lock;",imports,fields,...get.row,...set.row,aligned].join(" ");
  const ts=`import { AtomicU8, Ordering, u8, bool, assert, panic, Err } from "@rc2ts/sync";
export { Mutex as Lock, Box, type usize, Payload as Tag } from "@rc2ts/sync";
const UNINITIALIZED: u8 = 0;
const DYN_NOT_THREAD_SAFE: u8 = 1;
const DYN_THREAD_SAFE: u8 = 2;
const DYN_THREAD_SAFE_MODE: AtomicU8 = AtomicU8.new(UNINITIALIZED);

export function is_dyn_thread_safe(): bool {
    switch (DYN_THREAD_SAFE_MODE.load(Ordering.Relaxed)) {
        case DYN_NOT_THREAD_SAFE: return false;
        case DYN_THREAD_SAFE: return true;
        default: return panic(${JSON.stringify(message)});
    }
}

`+print(b,`export function set_dyn_thread_safe_mode(@mode: bool) {
    let @set: u8 = @mode ? DYN_THREAD_SAFE : DYN_NOT_THREAD_SAFE;
    let @was = DYN_THREAD_SAFE_MODE.compare_exchange(
        UNINITIALIZED, @set, Ordering.Relaxed, Ordering.Relaxed,
    );
    assert(@was.is_ok() || @was.eq(Err(@set)));
}

export type CacheAligned<T> = [T];
export function CacheAligned<T>(v: T): CacheAligned<T> { return [v]; }
`);
  const report=checkSimilarity(s.id+"::mode",rust,ts);
  return {rust,ts,report,spec:ctx.provide(s,"api",ts)};
}

export function tableApi(ctx:RecordIndex,s:RecordScope,name:string){
  const sync=binding(s,"CacheAligned","struct").owner;
  need(sync===s.parent?.()?.child("sync")&&s.primitive("usize")&&
    ["FnMut","Default","Box"].every(k=>s.prelude(k)),"table sync inputs");
  for(const k of ["CacheAligned","Lock"])same(s,"crate::sync::"+k,binding(s,k));
  signature(s,"use crate::sync::{CacheAligned,Lock,LockGuard,Mode,is_dyn_thread_safe};");
  const mode=modeApi(ctx,sync),self=ctx.relative(s,"api");
  need(dirname(self)===dirname(ctx.relative(sync,"api")),"sync module layout");
  const imports="use crate::sync::{CacheAligned,Lock,is_dyn_thread_safe};";
  const {tokens}=s.source();
  const at=tokens.findIndex((t,i)=>t==="const"&&tokens[i+1]==="SHARD_BITS");
  need(at>=0,"missing shard count");
  const fields=tokens.slice(at,tokens.indexOf(";",tokens.indexOf(";",at)+1)+1);
  const {bits}=read(fields,"const SHARD_BITS:usize=@@bits;const SHARDS:usize=1<<SHARD_BITS;");
  need(/^(0|[1-9]\d*)$/.test(bits[0])&&Number(bits[0])<31,"invalid array count");
  const {row}=decl(binding(s,name,"enum"));
  const a=read(row,`pub enum @store<@t>{
    @one(Lock<@t>),@many(Box<[CacheAligned<Lock<@t>>; SHARDS]>),
  }`);
  const impl=s.source().implementations;
  const defaults=impl.find(d=>bind(d.row,`
    impl<@t:Default> Default for @store<@t>{
      #[inline]fn default()->Self{Self::new(@t::default)}
    }`,a));
  const blocks=impl.filter(d=>bind(d.row,`impl<@t> @store<@t> @@body`,a));
  need(defaults&&blocks.length===1,"sharded Default and new");
  const block=blocks[0].row,open=block.indexOf("{");
  const ctor=[...members(block,open)].find(m=>m.row[m.start+1]==="new");
  need(ctor,"missing constructor");
  const names=read(ctor.row,`#[inline] pub fn new(mut @value:impl FnMut()->@t)->Self{
    if is_dyn_thread_safe(){
      return @store::@many(Box::new(
        [();SHARDS].map(|()|CacheAligned(Lock::new(@value()))),
      ));
    }
    @store::@one(Lock::new(@value()))
  }`,a);
  const count=s.source().items.get("shards");
  need(count,"shard count");
  read(count.row,"#[inline]pub fn shards()->usize{if is_dyn_thread_safe(){return SHARDS;}1}");
  const rust=[imports,...fields,...row,...defaults.row,...block.slice(0,open+1),...ctor.row,"}",...count.row].join(" ");
  const ts=`import { CacheAligned, Lock, is_dyn_thread_safe, Box, usize, Tag } from "./${basename(ctx.relative(sync,"api"))}";
const SHARD_BITS: usize = ${bits[0]};
const SHARDS: usize = 1 << SHARD_BITS;

`+print(names,`export type @store<@t> = Tag<{ @one: Lock<@t>, @many: Box<CacheAligned<Lock<@t>>[]> }>;
export const @store = {
    @one: Tag.one("@one"), @many: Tag.many("@many"),
    default<@t>(@t: {default: () => @t}): @store<@t> {
        return this.new(@t.default);
    },
    new<@t>(@value: () => @t): @store<@t> {
        if (is_dyn_thread_safe()) {
            return @store.@many(Box.new(
                [...Array(SHARDS)].map(() => CacheAligned(Lock.new(@value()))),
            ));
        }
        return @store.@one(Lock.new(@value()));
    }
};
export function shards(): usize {
    if (is_dyn_thread_safe()) {
        return SHARDS;
    }
    return 1;
}
`);
  const report=checkSimilarity(s.id+"::"+name,rust,ts);
  return {rust,ts,report,spec:ctx.provide(s,"api",ts),mode};
}

export function latchProtocol(row:Row){
  const a=bind(row,`
    use std::fmt::Debug;
    use std::hash::Hash;
    use std::num::NonZero;
    use std::sync::Arc;
    use parking_lot::{Condvar,Mutex};
    use rustc_data_structures::hash_table::HashTable;
    use rustc_data_structures::sharded::@store;
    use rustc_span::Span;
    use crate::queries::@tag;
    #[derive(Copy,Clone,Eq,PartialEq,Hash,Debug)]pub struct @idType(pub NonZero<u64>);
    #[derive(Clone,Debug)]pub struct @job<'@lt> @@properties
    impl<'@lt> @job<'@lt>{
      #[inline]pub fn new(@id:@idType,@span:Span,@parent:Option<@idType>)->Self{
        @job{@id,@span,@parent,@latch:None}
      }
    }
    pub enum @status<'@lt>{@started(@job<'@lt>),@poisoned,}
    pub struct @state<'@lt,@k> @@storage
    impl<'@lt,@k>Default for @state<'@lt,@k>{
      fn default()->@state<'@lt,@k>{@state{@active:Default::default()}}
    }
    #[derive(Debug)]pub struct @frame<'@lt> @@item
    #[derive(Debug)]pub struct @cycle<'@lt> @@stack
    #[derive(Debug)]pub struct @waiter<'@lt> @@request
    #[derive(Clone,Debug)]pub struct @latchType<'@lt> @@queue
    impl<'@lt> @latchType<'@lt>{
      pub fn new()->Self{@latchType{@waiters:Arc::new(Mutex::new(Some(Vec::new())))}}
    }`);
  if(!a)return;
  read(a.properties,"{pub @id:@idType,pub @span:Span,pub @parent:Option<@idType>,pub @latch:Option<@latchType<'@lt>>,}",a);
  read(a.storage,"{pub @active:@store<HashTable<(@k,@status<'@lt>)>>,}",a);
  read(a.queue,"{pub @waiters:Arc<Mutex<Option<Vec<Arc<@waiter<'@lt>>>>>>,}",a);
  return a;
}

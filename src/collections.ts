export {valueOrder,ScalarSlot,ValueSlot,ordTriple,ordPair,chooseValue,matchGroupsOfValues} from "./collection-cmp";
export {ScanRows,ScopedSet,type ScopedKey,ScopedMap,scopedEq,PeekRows,swapPair} from "./filtered-sequence";
export {IndexSet,IndexMap,IndexListMap,DefIndexSet,HirIdSet,HirIdMap} from "./index-collections";
export {DenseBitSet,equalBits} from "./bit_set";
export {Indexed,Ordering,Ord,mem,assert_eq,assert_ne,debug_assert,debug_assert_eq,type Idx} from "./indexed-storage";
// Host storage for compiler collections. IndexVec carries its Rust index
// type without changing the actual JavaScript array.
export type {Cases,bool,u8,u16,u32,u64,i8,i16,i32,i64,isize} from "./compat";
export type NamedCases<F> = import("./compat").Cases<F,{[K in keyof F]:K},"kind">;
declare const indexType:unique symbol;
export type IndexVec<I,T> = T[] & {readonly [indexType]?:(index:I)=>I};
export type SmallVec<A extends [unknown,number]> = A[0][];
export function smallvec_items<T>(...items:T[]):T[]{return items;}
// The supported operations expose a growable sequence. The inline array
// length remains part of the type. Capacity/layout queries need a different
// representation and are rejected by the reader.
export const SmallVec={
  new<A extends [unknown,number]>():SmallVec<A>{return [];},
  default<A extends [unknown,number]>():SmallVec<A>{return [];},
  with_capacity<A extends [unknown,number]>(n:number):SmallVec<A>{
    if(!Number.isInteger(n)||n<0||n>0xffffffff)throw RangeError("invalid SmallVec capacity");
    return [];
  },
  from_vec<A extends [unknown,number]>(items:A[0][]):SmallVec<A>{return items;},
  from_buf<A extends [unknown,number]>(items:A[0][]):SmallVec<A>{return items.slice();}
};
export type Vec<T> = T[];
export {Pairs,type Metric,checked_partition_point} from "./collection-pairs";
export {MetricFamily} from "./collection-metric";

import {IntoIter,type Pull} from "./collection-chain";
export {IntoIter,type Pull};
export {iter,CopySlice,Chainable,CRATE_OWNER_ID,type RawOwnerId,type HirId} from "./collection-chain";
export {PairSet,ClonePairs,slice_index} from "./collection-pair-set";
export {type DefId,DefIdMap,SymbolIdMap,LocalDefIdMap} from "./collection-symbols";
export {ArgVec,assert_index_eq,assert_debug,type DebugValue} from "./collection-arguments";

// Vec, ThinVec and the optional buffer use separate retain loops.
// A single generic loop mixes all three element types in Bun AOT,
// including when the callback is wrapped in a local closure.
// copyWithin keeps dense arrays and object identity. On unwind only the
// already rejected items are removed, leaving the unvisited suffix intact.
export class OwnedVec<T>{
  private readonly items:T[]=[];
  static new<T>(){return new OwnedVec<T>();}
  static with_capacity<T>(size:number){
    if(!Number.isSafeInteger(size)||size<0||size>0xffff_ffff)throw RangeError("invalid Vec capacity");
    return new OwnedVec<T>();
  }
  extend(values:readonly T[]){
    if(values===this.items)throw TypeError("cannot extend from the same vector");
    for(const value of values)this.items.push(value);
  }
  [Symbol.iterator](){return this.items.values();}
  into_iter<U extends {}>(this:OwnedVec<U>){return new IntoIter(this.items);}
  push(value:T){this.items.push(value);}
  iter():readonly T[]{return this.items;}
  // The translator uses this operation only for immutable Copy values.
  extend_from_slice(other:OwnedVec<T>){
    if(other===this)throw TypeError("cannot extend from the same vector");
    for(const item of other.items)this.items.push(item);
  }
  retain(test:(item:T)=>boolean){
    const data=this.items;
    let read=0,write=0;
    try{
      for(;read<data.length;read++)if(test(data[read])){
        if(write<read)data.copyWithin(write,read,read+1);
        write++;
      }
    }finally{
      if(write<read)data.splice(write,read-write);
    }
  }
}

export function thin_vec<T>(...values:T[]){return ThinVec.collect(values);}
// A borrowed sequence can be filtered or flattened without allocating
// intermediate arrays. Like Option<T>, null is reserved for exhaustion.
class MappedItems<T extends {},U extends {}>{
  constructor(private readonly input:Pull<T>,private readonly f:(item:T)=>U){}
  next(){
    const item=this.input.next();
    return item===null?null:this.f(item);
  }
}

class FilterItems<T extends {}>{
  constructor(private readonly input:SliceIter<T>,private readonly keep:(item:T)=>boolean){}
  next():T|null{
    for(let item=this.input.next();item!==null;item=this.input.next())if(this.keep(item))return item;
    return null;
  }
  map<U extends {}>(f:(item:T)=>U):Pull<U>{return new MappedItems(this,f);}
}

// A borrowed slice iterator can look ahead without consuming the next
// element. Stop exactly at the first error, including in the loop tail.
export class SliceIter<T extends {}>{
  private at=0;
  constructor(private readonly items:readonly T[]){}
  filter(keep:(item:T)=>boolean){return new FilterItems(this,keep);}
  peekable(){return this;}
  peek():T|null{return this.items[this.at]??null;}
  next():T|null{return this.at<this.items.length?this.items[this.at++]:null;}
}

// into_iter transfers the buffer. Mapping stays lazy until collection and
// visits each element once, even when the mapping function throws.
class ThinIntoIter<T>{
  constructor(private items:T[]|undefined){}
  map<R>(f:(value:T)=>R):{collect():ThinVec<R>}{
    if(!this.items)throw TypeError("consumed iterator");
    const values=this.items;
    this.items=undefined;
    return new ThinMapped(values,f);
  }
}
class ThinMapped<T,R>{
  constructor(private items:T[]|undefined,private readonly f:(value:T)=>R){}
  collect(){
    if(!this.items)throw TypeError("consumed map");
    const values=this.items,f=this.f;
    this.items=undefined;
    const out=ThinVec.new<R>();
    for(const value of values)out.push(f(value));
    return out;
  }
}

export class ThinVec<T>{
  private items:T[]=[];
  into_iter(){
    const values=this.items;
    this.items=[];
    return new ThinIntoIter(values);
  }
  static new<T>(){return new ThinVec<T>();}
  static default<T>(){return ThinVec.new<T>();}
  static collect<T>(items:readonly T[]){
    const out=ThinVec.new<T>();
    for(const item of items)out.push(item);
    return out;
  }
  extend(other:ThinVec<T>){
    if(other===this)throw TypeError("cannot extend from the same vector");
    for(const item of other.items)this.push(item);
  }
  is_empty(){return this.items.length===0;}
  push(value:T){this.items.push(value);}
  pop(){return this.items.pop();}
  drain(){return this.items.splice(0);}
  len(){return this.items.length;}
  first_mut(){return this.items[0]??null;}
  // JS arrays manage their own capacity. Check the maximum representable
  // length before the caller starts moving statements into this buffer.
  reserve(additional:number){
    const size=this.items.length+additional;
    if(!Number.isSafeInteger(additional)||additional<0||size>0xffffffff)throw RangeError("capacity overflow");
  }
  append(other:ThinVec<T>){this.extend(other);other.clear();}
  clear(){this.items.length=0;}
  iter():readonly T[]{return this.items;}
  as_slice():readonly T[]{return this.items;}
  as_mut_slice(){return this.items;}
  iter_mut(){return this.items;}
  retain(test:(item:T)=>boolean){
    const data=this.items;
    let read=0,write=0;
    try{
      for(;read<data.length;read++)if(test(data[read])){
        if(write<read)data.copyWithin(write,read,read+1);
        write++;
      }
    }finally{
      if(write<read)data.splice(write,read-write);
    }
  }
  retain_mut(test:(item:T)=>boolean){this.retain(test);}
}

// A mutable handle inside Option owns its buffer until a swap. It stays
// separate from the outer vector so Bun sees stable element types when
// both vectors are mutated by the same callback.
class VecRef<T>{
  private readonly items:T[]=[];
  static new<T>(){return new VecRef<T>();}
  is_empty(){return this.items.length===0;}
  push(value:T){this.items.push(value);}
  clear(){this.items.length=0;}
  as_slice():readonly T[]{return this.items;}
  as_mut_slice(){return this.items;}
  retain(test:(item:T)=>boolean){
    const data=this.items;
    let read=0,write=0;
    try{
      for(;read<data.length;read++)if(test(data[read])){
        if(write<read)data.copyWithin(write,read,read+1);
        write++;
      }
    }finally{
      if(write<read)data.splice(write,read-write);
    }
  }
  extend_from_slice(source:readonly T[]){
    const n=source.length;
    for(let i=0;i<n;i++)this.items.push(source[i]);
  }
  append(other:VecRef<T>){
    if(other===this)throw TypeError("append requires distinct vectors");
    this.extend_from_slice(other.items);
    other.clear();
  }
}

export class Option<T>{
  value:(T extends ThinVec<infer A>?VecRef<A>:T)|null=null;
  as_mut(){return this;}
  get(){return this.value;}
  get_or_insert_default<U>(this:Option<ThinVec<U>>):VecRef<U>{
    return this.value??=VecRef.new<U>();
  }
  unwrap(){
    if(this.value===null)throw Error("unwrapped None");
    return this.value;
  }
}
export function swap<T>(a:Option<T>,b:Option<T>){
  const first=a.value;
  a.value=b.value;
  b.value=first;
}
export function match<T,R>(cell:Option<ThinVec<T>>,arms:{None:()=>R;Some:(value:VecRef<T>)=>R}){
  const value=cell.value;
  return value===null?arms.None():arms.Some(value);
}
// A verified #[cold] forwarding hint. Its only consumer is the emitted
// immediate invocation outline(() => body)(). Keeping the actual call at
// this site preserves the closure and lets AOT see a single callee.
export function outline<R>(f:()=>R):()=>R{return f;}

// The projected cache has no interior references escaping a JS agent.
// Each shared handle counts once, even if the JS handle is borrowed.
type Shared<T>={value:T;owners:number};
export class Arc<T>{
  private released=false;
  private constructor(private readonly shared:Shared<T>){}
  private cell(){
    if(this.released)throw ReferenceError("released Arc");
    return this.shared;
  }
  static new<T>(value:T,replaced?:Arc<T>){
    const next=new Arc({value,owners:1});
    replaced?.release();
    return next;
  }
  static clone<T>(source:Arc<T>){
    const cell=source.cell();
    cell.owners++;
    return new Arc(cell);
  }
  static get_mut<T>(source:Arc<T>):{value:T}|null{
    const cell=source.cell();
    return cell.owners===1?cell:null;
  }
  static ptr_eq<T>(a:Arc<T>,b:Arc<T>){return a.cell()===b.cell();}
  get value():Readonly<T>{return this.cell().value;}
  release(){
    const cell=this.cell();
    cell.owners--;
    this.released=true;
  }
  [Symbol.dispose](){this.release();}
}

// Rc shares the same payload between local owners. A separate class keeps
// its type distinct from Arc, including when the two are imported as aliases.
export class Rc<T>{
  private constructor(private readonly handle:Arc<T>){}
  static new<T>(value:T){return new Rc(Arc.new(value));}
  static clone<T>(source:Rc<T>){return new Rc(Arc.clone(source.handle));}
  static ptr_eq<T>(a:Rc<T>,b:Rc<T>){return Arc.ptr_eq(a.handle,b.handle);}
  get value():Readonly<T>{return this.handle.value;}
  release(){this.handle.release();}
  [Symbol.dispose](){this.release();}
}

export {OnceLock} from "./once-lock";
export * as text_io from "./collection-text-io";
export {usize,max,FxHashMap,Iterator} from "./collection-map";
export {Iter} from "./collection-map";
export {type GraphIndex,view,nodes,into_flat_iter} from "./collection-node-view";
export {Vector,Stack,Lifo,Flags,IndexSlice,ControlFlow,fmt} from "./collection-traversal";
export {type NextCursor,type SizedCursor,type DoubleCursor,SliceView} from "./collection-bi";
export {assert,None,Some,type Option as Optional} from "./compat";
export {debug_fmt,write_debug,write_record} from "./debug-format";
export {check,format} from "./collection-traversal";
export {type Key,RowSlots,RowKeys,IndexedRows,retainRows,repeat_n,iter_enumerated,I,Usize,U32,Indices,type Cursor,List,checkIndexed} from "./collection-indexed";
export {ObjectIndexVec} from "./collection-stack";
export {type IndexSlice as OrderSlice,Idx as Index,Nullable,Objects,Intervals,Buckets,indexOption,size_of,newtype_index,Range,smallvec,min,identity,Vec as BufferVec} from "./collection-ordered";
export {u32 as checkedU32} from "./compat";
// Immutable MIR projections expose indexed storage as a shared slice.
// A phantom key separates incompatible index spaces at API boundaries.
declare const keyType:unique symbol;
export type IndexView<I extends number,T>=readonly T[] & {readonly [keyType]?:I};
export {BTreeSet} from "./ordered-map";
export {expect,iter_nodes,assert_strings_eq,index,Slots,Rows,join} from "./collection-rows";

// A single-payload enum constructor retains its Rust call shape.
export function variant<K extends string>(tag:K){
  return <T>(data:T)=>({tag,data});
}
export {FxIndexMap,FnOnce,type FnSlot} from "./collection-buckets";
export type Payloads<F> = { [K in keyof F]: F[K] extends [infer T] ? {tag:K,payload:T} : never }[keyof F];
export {Lists,successors} from "./collection-lists";

// The default interned bound-variable list is the canonical empty list.
// This projection observes only emptiness and the derived visit operation.
export interface Interner { readonly BoundVarKinds: readonly [] }
export interface TypeVisitable<I extends Interner> { has_escaping_bound_vars(): boolean }
const emptyBoundVars=Object.freeze([] as const);
export const Default={default(){return emptyBoundVars;}};

export {IndexValues,swap_slice,slice_iter,slice_prefix,SharedSlice,RecordSlice,RecordVec,RecordVecMap,type OptionIterator} from "./collection-slices";
export {str,Result,Err,assert_matches,assert_slice_eq} from "./collection-parse";
export {struct,impl,type Self,indexSize,ThreadLocalIndex,serde,serde_json} from "./index-serializer";
export type {Result as IndexResult} from "./compat";
export {Graph,Edge,Node,NodeStyle,FmtBuf,zip_labels,enumerated_rows} from "./collection-drawing";
export {io,type Write,type GraphvizSettings,write,writeln,Ok,iterator} from "./collection-dot";
// DFS only relies on these cursor operations. Implementations own their storage.
export {slotAt,bounds} from "./collection-rows";
export type Nodes<T extends number>=Pick<import("./collection-map").Iterator<T>,"next"|"filter"|typeof Symbol.iterator> & {by_ref():Iterable<T>};
export {Lookup,Unique,IndexStream} from "./collection-chunks";
export {OptionalRows} from "./collection-rows";
export {VecDeque,Coordinates,IndexFilter} from "./collection-pair-set";
export {FxIndexSet,matchesPayload} from "./collection-buckets";
export {type ExtendUnord,UnordSet} from "./collection-symbols";
export {formatDebug,writeDebug,debugList,ReportSlice,ReportedRows,debugWrite} from "./collection-reports";
export {CollectedIndexVec} from "./collection-project";
export {ByteIndexVec,ReusableVec,PoolRows,prefix,next_power_of_two,repeat} from "./collection-bytes";
export * as pair_ops from "./collection-ops";
export {PairRows,zip_iter} from "./collection-zip";
export {MapFilters,InternedSet,InlineVec,MappedRows,FlatRows,singleVec,BorrowedRows,VectorList,smallvec as small_rows} from "./collection-filter-pair";
export {PairIndexMap,WordIndexMap} from "./collection-pair-index";
export {IndexedDeque,boxedSome,type BoxedOption,type ReadIndex,type WriteIndex,dequeIndex} from "./indexed-deque";
export {OrderedIndex} from "./collection-ordered-index";
export * as vector_ptr from "./collection-pointer";

// A ThinVec view for iterator chains using Rust predicates. Borrow the
// original items when mutating them, with an independent outer allocation.
export class ThinSequence<T>{
  private constructor(private readonly items:T[]){}
  static collect<T>(values:readonly T[]){
    const out:T[]=[];
    for(const item of values)out.push(item);
    return new ThinSequence(out);
  }
  len(){return this.items.length;}
  iter(){return this;}
  iter_mut(){return this;}
  as_slice():readonly T[]{return this.items;}
  for_each(f:(item:T)=>void){for(const value of this.items)f(value);}
  all(f:(item:T)=>boolean){for(const value of this.items)if(!f(value))return false;return true;}
  any(f:(item:T)=>boolean){for(const value of this.items)if(f(value))return true;return false;}
}
export {IndexVec as MirRows,type IndexSlice as MirSlice,SmallVec as InlineRows,Vec as CollectVec} from "./mir-edges";
export * as point_slice from "./point-slice";
export {Enumerate,ExactSizeIterator,type Iterator as IterSource,IterOption,sliceIndex,None as iterNone,Some as iterSome} from "./std-enumerate";

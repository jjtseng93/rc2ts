import * as g from "../output/rustc_type_ir/src/generic_visit";
import type {Interner,crate,std} from "../output/rustc_type_ir/src/@generic_visit";
import {Ok,Err} from "../src/compat";
class Trace {s="";}
class Leaf implements g.GenericTypeVisitable<Trace>{
  constructor(readonly id:string){}
  generic_visit_with(visitor:Trace){visitor.s+=this.id;}
}
class Dict{constructor(readonly pairs:[Leaf,Leaf][]){} entries(){return this.pairs;}hasher(){return new Leaf("#");}}
class Keys{constructor(readonly items:Leaf[]){} values(){return this.items;}hasher(){return new Leaf("*");}}
export function verify(){
 const a=new Leaf("a"),b=new Leaf("b"),v=new Trace(),list=[a,b];
 new g.ForRef<Trace,Leaf>(a).generic_visit_with(v);
 new g.ForPair<Trace,Leaf,Leaf>([a,b]).generic_visit_with(v);
 new g.ForTriple<Trace,Leaf,Leaf,Leaf>([a,b,b]).generic_visit_with(v);
 new g.ForBox<Trace,Leaf>(a).generic_visit_with(v);
 new g.ForArc<Trace,Leaf>(b).generic_visit_with(v);
 const ok=Ok(a),err=Err(b);
 new g.ForResult<Trace,Leaf,Leaf>(ok).generic_visit_with(v);
 new g.ForResult<Trace,Leaf,Leaf>(err).generic_visit_with(v);
 new g.ForThinVec<Trace,Leaf>(list).generic_visit_with(v);
 new g.ForSmallVec<Trace,Leaf,1>(list).generic_visit_with(v);
 new g.ForSlice<Trace,Leaf>(list).generic_visit_with(v);
 new g.ForArray<Trace,Leaf,2>([a,b]).generic_visit_with(v);
 new g.ForIndexVec<Trace,Leaf,number>(list).generic_visit_with(v);
 new g.ForPhantomData<Leaf,Trace>({} as std.marker.PhantomData<Leaf>).generic_visit_with(v);
 new g.ForBuildHasherDefault<Leaf,Trace>({} as std.hash.BuildHasherDefault<Leaf>).generic_visit_with(v);
 new g.ForFnSigKind<Interner,Trace>({} as crate.FnSigKind<Interner>).generic_visit_with(v);
 const m=new Dict([[a,b],[b,a]]),s=new Keys([b,a]);
 new g.ForHashMap<Trace,Leaf,Leaf,Leaf>(m).generic_visit_with(v);
 new g.ForHashSet<Trace,Leaf,Leaf>(s).generic_visit_with(v);
 new g.ForIndexMap<Trace,Leaf,Leaf,Leaf>(m).generic_visit_with(v);
 new g.ForIndexSet<Trace,Leaf,Leaf>(s).generic_visit_with(v);
 if(v.s!=="aababbababababababababba#ba*abba#ba*")throw Error(v.s);
 const pair=new g.ForPair<Trace,Leaf,Leaf>([new Leaf("🦀"),new Leaf("中文")]);
 const nested=new g.ForVec<Trace,typeof pair>([pair,pair]);
 const messages=new Trace();
 new g.ForOption<Trace,typeof nested>(nested).generic_visit_with(messages);
 new g.ForOption<Trace,typeof nested>(null).generic_visit_with(messages);
 if(messages.s!=="🦀中文🦀中文")throw Error(messages.s);
}
if(import.meta.main)verify();

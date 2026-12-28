import {PlaceExt} from "../output/rustc_borrowck/src/place_ext";
import {
  Mutability as M, ExitTag, type LocalsStateAtExit as Exit, ProjectionElem as P, TyKind as ty,
  type Kind, type Body, type PlaceElem, type PlaceRef, type TyCtxt,
} from "../output/rustc_borrowck/src/place_ext.imports";
import {RustIterator} from "../src/compat";
import {DenseBitSet} from "../src/bit_set";
import {onTrace} from "../src/flow";

type C="arena";
type Projection=[PlaceRef<C>,PlaceElem];
const tcx={name:"🦀"} as unknown as TyCtxt<C>;
let reads=0,checks=0,trace="";
const off=onTrace(event=>{
  const args=event.value;
  if(event.pattern!=="ignore_borrow: local {:?} => {:?}"||!Array.isArray(args)||args[0]!==1)
    throw Error("trace payload");
  trace+=args[1]?"t":"f";
});

class Base implements PlaceRef<C>{
  constructor(readonly value:Kind,readonly container:Body<C>){}
  ty(body:Body<C>,ctx:TyCtxt<C>){
    if(body!==this.container||ctx!==tcx)throw Error("incorrect context");
    checks++;
    return {ty:this};
  }
  kind(){return this.value;}
}
class Path extends RustIterator<Projection>{
  private index=0;
  constructor(private steps:Projection[]){super();}
  next(){
    reads++;
    if(this.index===this.steps.length)return null;
    return this.steps[this.index++];
  }
}
class Place{
  readonly local=1;
  constructor(readonly steps:Projection[]){}
  iter_projections(){return new Path(this.steps);}
}
function state(invalidated:boolean){
  const set=DenseBitSet.new_empty<number>(3);
  if(invalidated)set.insert(1);
  return {tag:ExitTag.SomeAreInvalidated,has_storage_dead_or_moved:set} as const;
}
const all={tag:ExitTag.AllAreInvalidated} as const;
const not=state(false),dead=state(true);
const shared={tag:ty.Ref,mutability:M.Not} as const,unique={tag:ty.Ref,mutability:M.Mut} as const;
const ptr={tag:ty.RawPtr} as const,other={tag:ty.Array} as const;
let total=0;
function check(exit:Exit,mutability:M,thread:boolean,path:(Kind|null)[],want:boolean,pulls:number,types:number){
  const decl={mutability,is_ref_to_thread_local(){return thread;}};
  const body:Body<C>={local_decls:{ index(i:number){ if(i!==1)throw Error("wrong local");return decl; } }};
  const steps=path.map<Projection>(k=>[new Base(k??other,body),{tag:k===null?P.Field:P.Deref}]);
  const receiver=new PlaceExt<C>(new Place(steps));
  reads=0;checks=0;
  const got=receiver.ignore_borrow(tcx,body,exit);
  if(got!==want||reads!==pulls||checks!==types)throw Error("case "+total+" reads "+reads+" checks "+checks);
  total++;
}
check(not,M.Not,false,[ptr],true,0,0);
check(not,M.Mut,false,[],false,1,0);
check(dead,M.Not,false,[],false,1,0);
check(all,M.Mut,false,[null,ptr,ptr],true,2,1);
check(all,M.Not,false,[shared,ptr],true,1,1);
check(all,M.Mut,true,[shared],false,2,1);
check(all,M.Mut,true,[shared,shared],true,2,2);
check(all,M.Mut,true,[null,shared],true,2,1);
check(all,M.Mut,false,[unique,null,other],false,4,2);
check(all,M.Mut,true,[unique,ptr,shared],true,2,2);
off();
if(trace!=="tff")throw Error("missing events");
console.log(total,trace);

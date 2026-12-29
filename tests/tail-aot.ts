import type {Region} from "types/rustc_middle/ty";
import {TailCopyToMove} from "../output/rustc_mir_transform/src/tail_copy_to_move";
import type {Place,Operand,Statement,Body,Block,BasicBlock,Local,TyCtxt,Rvalue} from "../output/rustc_mir_transform/src/tail_copy_to_move.api";
import {WithRetag} from "../output/rustc_middle/src/mir/syntax.places.StatementKind.Rvalue.BorrowKind";
import type {VariantIdx} from "types/rustc_abi";
import {Iterator,ThinVec} from "../src/collections";
type T=1;
type Arg=Operand<T>;
type Slot=Statement<T>;
type Use=Extract<Rvalue<T>,{tag:"Aggregate"}>["Aggregate"][1];
type ExitKind=Block<T>["terminator"]["kind"];
const local=(n:number)=>n as Local;
const bb=(n:number)=>n as BasicBlock;
class Terminal<K extends string,B extends BasicBlock|undefined,A extends Address|undefined>{
  readonly loop_hint_attrs=ThinVec.new<never>();
  readonly unwind={tag:"Continue" as const};
  readonly replace=false;
  readonly drop=null;
  constructor(readonly tag:K,readonly target:B,readonly place:A){}
}
const ret:ExitKind=new Terminal("Return",undefined,undefined);
class Offset {readonly tag="Index";constructor(readonly data:Local){}}
class Deref{readonly tag="Deref";}
class Address implements Place<T>{
  readonly local;
  readonly projection:Place<T>["projection"];
  constructor(n:number,index?:number){
    this.local=local(n);
    this.projection=index===undefined?[]:index<0?[new Deref()]:[new Offset(local(index))];
  }
  is_indirect_first_projection(){return this.projection.length>0&&this.projection[0].tag==="Deref";}
  as_ref(){return this;}
  accessed_locals(){
    const locals=[this.local];
    for(const elem of this.projection)if(elem instanceof Offset)locals.push(elem.data);
    return locals;
  }
}
class TailExit{
  constructor(readonly terminal:ExitKind){}
  get kind(){return this.terminal;}
  successors(){const k=this.kind;return new Iterator("target" in k&&typeof k.target==="number"?[k.target]:[]);}
  edges(){const k=this.kind;return k.tag==="Goto"||k.tag==="Drop"?{kind:"Single",target:k.target} as const:{kind:"None"} as const;}
}
function goto(n:number):ExitKind{return new Terminal("Goto",bb(n),undefined);}
class TailRow implements Block<T>{
  readonly terminator;
  constructor(readonly statements:Slot[],kind:ExitKind){this.terminator=new TailExit(kind);}
}
class Preds {
  constructor(readonly predecessor_lists:BasicBlock[][]){}
  at(block:BasicBlock){return this.predecessor_lists[block>>>0];}
  clone(){
    const copy:BasicBlock[][]=[];
    for(const row of this.predecessor_lists)copy.push(row.slice());
    return new Preds(copy);
  }
}
class TailBlocks{
  constructor(readonly basic_rows:TailRow[]){}
  len(){return this.basic_rows.length;}
  at(block:BasicBlock){return this.basic_rows[block>>>0];}
  values(){return this.basic_rows;}
  iter_enumerated(){
    const result:{v0:BasicBlock,v1:TailRow}[]=[];
    for(let i=0;i<this.basic_rows.length;i++)result.push({v0:bb(i),v1:this.basic_rows[i>>>0]});
    return result;
  }
  as_mut_preserves_cfg(){return this;}
  predecessors(){
    const values:BasicBlock[][]=[];
    for(let i=0;i<this.basic_rows.length;i++)values.push([]);
    for(const {v0:b,v1:r} of this.iter_enumerated()){
      const targets=r.terminator.successors();
      for(let t=targets.next();t!==null;t=targets.next())values[t>>>0].push(b);
    }
    return new Preds(values);
  }
}
class ByValue{tag:"Copy"|"Move"="Copy";constructor(readonly data:Address){}}
function copy(n:number,index?:number):Arg{return new ByValue(new Address(n,index));}
class Assign{readonly tag="Assign";constructor(readonly Assign:{first:Address;second:Rvalue<T>}){}}
class StorageDead{readonly tag="StorageDead";constructor(readonly StorageDead:Local){}}
class Used{readonly tag="Use";constructor(readonly Use:[Arg,WithRetag]){}}
class Tuple{readonly tag="Aggregate";constructor(readonly Aggregate:[{tag:"Tuple"},Use]){}}
class TailStatement{constructor(readonly kind:Slot["kind"]){}}
function stmt(kind:Slot["kind"]){const value:{kind:Slot["kind"]}=new TailStatement(kind);return value as Slot;}
function assign(dest:Address,rhs:Rvalue<T>){
  return stmt(new Assign({first:dest,second:rhs}));
}
function use(n:number,op:Arg,index?:number){return assign(new Address(n,index),new Used([op,WithRetag.No]));}
function aggregate(ops:readonly Arg[]){return assign(new Address(0),new Tuple([{tag:"Tuple"},ops as Use]));}
export function run(){
  const left=copy(6),right=copy(6),early=copy(9),blocked=copy(10),indexed=copy(7),after=copy(8),drop=copy(11);
  const fields=[copy(8),copy(8),copy(2),copy(0)];
  const indirect=copy(5,-1),before=copy(8),nonlocal=copy(11),later=copy(3);
  const dropped=copy(8),discriminant=copy(9);
  const rows=[

    new TailRow([use(4,early),use(2,blocked),use(5,left)],goto(3)),
    new TailRow([use(5,right),use(5,indexed),use(5,after,7),stmt(new StorageDead(local(5)))],goto(3)),
    new TailRow([use(3,drop),assign(new Address(0),{tag:"Ref",Ref:[{} as Region<T>,{tag:"Shared"},new Address(2,1)]})],new Terminal("Drop",bb(3),new Address(10))),
    new TailRow([aggregate(fields)],ret),
    new TailRow([use(4,before),aggregate([indirect,later])],ret),
    new TailRow([use(3,nonlocal,-1)],ret),
    new TailRow([use(10,dropped)],ret),
    new TailRow([use(3,discriminant),stmt({tag:"SetDiscriminant",place:new Address(1,9),variant_index:0 as VariantIdx})],ret),
  ];
  const body:Body<T>={basic_blocks:new TailBlocks(rows),local_decls:Array(12).fill(null)};
  new TailCopyToMove<T>().run_pass({} as TyCtxt<T>,body);
  const out:string[]=[];
  for(const arg of [left,right,early,blocked,indexed,after,drop,...fields,indirect,before,nonlocal,later,dropped,discriminant])out.push(arg.tag);
  return out.join(",");
}
if(import.meta.main)console.log(run());

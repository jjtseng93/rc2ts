import {Pair} from "../src/compat";
import {MaybeBorrowedLocals,borrowed_locals} from "../output/rustc_mir_dataflow/src/impls/borrowed_locals";
import {type Local,type Statement,type StatementKind,type Rvalue,type Terminator} from "../output/rustc_mir_dataflow/src/impls/borrowed_locals.imports";
import {type BasicBlockData} from "../output/rustc_mir_dataflow/src/impls/@borrowed_locals";
import {type BasicBlock} from "../output/rustc_mir_dataflow/src/framework/direction.imports";
import {DenseBitSet,Iterator,IndexedRows,Indexed,newtype_index} from "../src/collections";
import type {Region,Ty} from "../output/@deps/compiler/types/rustc_middle/ty.exports";
import type {Mutability} from "../output/@deps/compiler/types/rustc_ast.exports";
const b=(n:number)=>n as BasicBlock;
const l=(n:number)=>n as Local;
function place(n:number,...projection:({tag:"Deref"}|{tag:"PhantomDeref"})[]){return {local:l(n),projection};}
class Row{readonly kind;constructor(kind:StatementKind<number>){this.kind=kind;}}
function stmt(kind:StatementKind<number>){return new Row(kind) as Statement<number>;}
function assign(value:Rvalue<number>){return stmt({tag:"Assign",Assign:new Pair(place(0),value)});}
class Exit implements Terminator<number>{
 readonly kind;
 constructor(place_:ReturnType<typeof place>){
   this.kind={tag:"Drop",place:place_,target:b(0),unwind:{tag:"Continue"},replace:false,drop:null} as const;
 }
 successors(){return new Iterator([this.kind.target]);}
 edges(){return {kind:"Single",target:this.kind.target} as const;}
}
type Ref=Extract<Rvalue<number>,{tag:"Ref"}>["Ref"];
function ref(a:Ref[0],b:Ref[1],c:Ref[2]){return assign({tag:"Ref",Ref:[a,b,c]});}
type RawPtr=Extract<Rvalue<number>,{tag:"RawPtr"}>["RawPtr"];
function rawPtr(a:RawPtr[0],b:RawPtr[1]){return assign({tag:"RawPtr",RawPtr:[a,b]});}
type Reborrow=Extract<Rvalue<number>,{tag:"Reborrow"}>["Reborrow"];
function reborrow(a:Reborrow[0],b:Reborrow[1],c:Reborrow[2]){return assign({tag:"Reborrow",Reborrow:[a,b,c]});}
const region={} as Region<number>;
const rows:BasicBlockData<number>[]=[{
 statements:[
  rawPtr(0,place(1)),
  ref(region,{tag:"Shared"},place(2)),
  ref(region,{tag:"Fake",data:0},place(3)),
  ref(region,{tag:"Mut",kind:0},place(4)),
  ref(region,{tag:"Shared"},place(5,{tag:"Deref"})),
  rawPtr(0,place(6,{tag:"PhantomDeref"})),
  reborrow({} as Ty<number>,0 as Mutability,place(31)),
  stmt({tag:"StorageDead",StorageDead:l(2)}),
  stmt({tag:"Nop"})
 ],terminator:new Exit(place(10))
}];
class Blocks extends IndexedRows<BasicBlock,BasicBlockData<number>>{
 constructor(){super(rows,newtype_index<BasicBlock>(0xffffff00));}
 predecessors(){return Indexed.from_fn_n<BasicBlock,BasicBlock[]>(()=>[],rows.length);}
}
const body={basic_blocks:new Blocks(),local_decls:Array(35).fill(null)};
const all=borrowed_locals(body);
console.log(all.debug());
const analysis=new MaybeBorrowedLocals<number>();
const state=analysis.bottom_value(body);
analysis.initialize_start_block(body,state);
analysis.Direction.apply_effects_in_block(analysis,body,state,b(0),rows[0],()=>{});
console.log(state.debug());
const drop=new Exit(place(34));
MaybeBorrowedLocals.gen_terminator(state,drop);
console.log(state.debug());
const small=DenseBitSet.new_empty<Local>(2);
small.clone_from(state);
const copied=small.clone();
small.remove(l(34));
console.log(copied.debug(),small.debug());

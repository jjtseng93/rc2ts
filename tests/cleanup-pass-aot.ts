import {CleanupPostBorrowck} from "../output/rustc_mir_transform/src/cleanup_post_borrowck";
import {type Body,type TyCtxt,PassPolicy,PointerCoercion} from "../output/rustc_mir_transform/src/cleanup_post_borrowck.imports";
import {PassCtx} from "../output/rustc_mir_transform/src";
import {BasicBlockData} from "../output/rustc_middle/src/mir";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
import {Arc,ThinVec} from "../src/collections";
import {Pair,EnumTriple} from "../src/compat";

class Operand { constructor(readonly index:number){} }

class Pointer { constructor(readonly tag:number,readonly data:number){} }
class CastKind { readonly tag="PointerCoercion"; constructor(readonly data:(Pointer|Operand)[]){} }
class BorrowKind { constructor(readonly tag:string,readonly data:number){} }
class RefValue { readonly tag="Ref"; constructor(readonly Ref:(Operand|BorrowKind)[]){} }
class UseValue { readonly tag="Use"; constructor(readonly Use:Operand[]){} }
class CastValue { readonly tag="Cast"; constructor(readonly Cast:EnumTriple<{tag:string},Operand,Operand>){} }
type Rval=RefValue|UseValue|CastValue;
class Plain { constructor(readonly tag:string,readonly data:unknown){} }
class Assigned { readonly tag="Assign"; constructor(readonly Assign:Pair<Operand,Rval>){} }
class Covered { readonly tag="Coverage"; constructor(readonly Coverage:Coverage){} }
type StmtKind=Plain|Assigned|Covered;
class Coverage {
  constructor(readonly point:boolean){}
  is_removed_after_analysis(){return this.point;}
}
class Stmt {
  drops=0;
  constructor(public kind:StmtKind){}
  make_nop(drop:boolean){
    if(!drop||this.kind.tag==="Nop")throw Error("unexpected debug handling");
    this.kind=new Plain("Nop",null);
    this.drops++;
  }
}
type End={tag:string;real_target?:number;target?:number;loop_hint_attrs?:ThinVec<unknown>};

class Terminal {
  constructor(public kind:End){}
}
function block(term:Terminal,stmts:Stmt[]){
  const b=BasicBlockData.new(term as unknown as BasicBlockData<unknown>["terminator"],false);
  for(const row of stmts)b.statements.push(row as unknown as Parameters<typeof b.statements.push>[0]);
  return b;
}

const tcx={} as TyCtxt<unknown>;
const pass=new CleanupPostBorrowck();
if(pass.name()!=="CleanupPostBorrowck"||pass.policy(new PassCtx(tcx.sess,0))!==PassPolicy.Required)throw Error("required policy");
class Annotations {
  private readonly list:Operand[]=[];
  push(value:Operand){this.list.push(value);}
  is_empty(){return this.list.length===0;}
  clear(){this.list.length=0;}
}
const annotations=new Annotations();
annotations.push(new Operand(3));
const locals=[{user_ty:2},{user_ty:1}];
class Branch {
  get real_target(){return this.destination;}
  constructor(readonly tag:string,readonly destination:number,readonly imaginary_target:number|null,readonly unwind:{tag:string}|null){}
}
class Return { readonly tag="Return"; }
const edge=new Branch("FalseEdge",0,2,null);
const unwind=new Branch("FalseUnwind",1,null,{tag:"Continue"});
const term1=new Terminal(edge);
const term2=new Terminal(unwind);
const term3=new Terminal(new Return());
const dropped=[
  new Stmt(new Plain("AscribeUserType",new Operand(0))),new Stmt(new Plain("FakeRead",new Operand(0))),
  new Stmt(new Plain("BackwardIncompatibleDropHint",new Operand(0))),
  new Stmt(new Covered(new Coverage(true)))
];
const kept=[new Stmt(new Plain("StorageLive",new Operand(1))),new Stmt(new Covered(new Coverage(false)))];
function assign(value:Rval){return new Stmt(new Assigned(new Pair(new Operand(0),value)));}
function reference(kind:string){return assign(new RefValue([new Operand(0),new BorrowKind(kind,0),new Operand(1)]));}
dropped.push(reference("Fake"));
kept.push(reference("Shared"),assign(new UseValue([new Operand(1),new Operand(1)])));
const basic_blocks=BasicBlocks.new([block(term1,dropped),block(term2,kept),block(term3,[])]);
const source=new Operand(2),ty=new Operand(3);
const pointers=[];
for(const tag of [PointerCoercion.MutToConstPointer,PointerCoercion.ArrayToPointer,PointerCoercion.Unsize,PointerCoercion.ClosureFnPointer]){
  const data=new EnumTriple<{tag:string},Operand,Operand>(new CastKind([new Pointer(tag,0),new Operand(0)]),source,ty);
  pointers.push(data);
  basic_blocks.as_mut_preserves_cfg()[2].statements.push(assign(new CastValue(data)) as unknown as Parameters<BasicBlockData<unknown>["statements"]["push"]>[0]);
}
const body={basic_blocks,user_type_annotations:{raw:annotations},local_decls:locals} as unknown as Body<unknown>;
const initial=basic_blocks.cfg_cache();
pass.run_pass(tcx,body);
const current=basic_blocks.cfg_cache();
if(Arc.ptr_eq(initial,current))throw Error("cache was not invalidated");
for(const stmt of dropped)if(stmt.drops!==1||stmt.kind.tag!=="Nop")throw Error("missing removal");
for(const stmt of kept)if(stmt.drops!==0)throw Error("unexpected removal");
for(const [i,entry] of pointers.entries()){
  const cast=entry.first;
  if(cast.tag!==(i<2?"PtrToPtr":"PointerCoercion")||entry.second!==source||entry.third!==ty)throw Error("cast");
}
if(!annotations.is_empty()||locals.some(local=>local.user_ty!==null))throw Error("annotations");
if(term1.kind.tag!=="Goto"||term1.kind.target!==0||term2.kind.tag!=="Goto"||term2.kind.target!==1||
   !term1.kind.loop_hint_attrs?.is_empty()||term1.kind.loop_hint_attrs===term2.kind.loop_hint_attrs||term3.kind.tag!=="Return")
  throw Error("targets and loop hints");
pass.run_pass(tcx,body);
const final=basic_blocks.cfg_cache();
if(!Arc.ptr_eq(current,final))throw Error("unnecessary invalidation");
initial.release();current.release();final.release();

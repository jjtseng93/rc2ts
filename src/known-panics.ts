import type {Builder} from "../output/rustc_mir_build/src/builder/expr/into.partial";
import type {BasicBlockData,SourceInfo as Location} from "../output/rustc_middle/src/mir/mod.partial";
import {BinOp,type Operand,type ConstOperand,type AssertKind as Assertion} from "../output/rustc_middle/src/mir/syntax.partial";
import {overflowing_to_wrapping} from "../output/rustc_middle/src/mir/statement.partial";
import {fmt_assert_args} from "../output/rustc_middle/src/mir/terminator.partial";
import {ImmTy,layout_of,type TyAndLayout} from "./const-scalar";
import {InterpCx as ScalarCx} from "../output/rustc_const_eval/src/interpret/operator.partial";
import {RvalueData} from "./mir";
import {IndexVec as MirFields,Place,LocalPlace,Constant} from "./mir-values";
import type {SourceScopeData} from "./mir-scopes";
import type {HirId,Span} from "./thir";
import type {Statement,Terminator,Const,PlaceElem,Rvalue} from "./mir";
export type {BasicBlockData,Statement,Terminator,Rvalue,Operand,ConstOperand,Location};
export {Place,MirFields,LocalPlace};
export {ImmTy};
export {is_overflowing,wrapping_to_overflowing} from "../output/rustc_middle/src/mir/statement.partial";
export {BinOp,UnOp,type AssertMessage} from "../output/rustc_middle/src/mir/syntax.partial";
export {Constant, Move, Copy, operand_ty} from "./mir-values";
export {type BasicBlock,type Local} from "./mir";
export {type bool,type Option,None} from "./compat";

type Mir<T>=ReturnType<Builder<T>["build"]>;
// An outer scope inherits the owner’s lint root.
class Scope {
  constructor(readonly index:number,readonly root:HirId){}
  lint_root(scopes:SourceScopeData[]){return scopes[Number(this.index)].local_data.lint_root??this.root;}
}
export type SourceInfo={scope:Scope,span:Span};
export class Body<T> {
  readonly basic_blocks:Mir<T>["basic_blocks"];
  readonly source_scopes:SourceScopeData[];
  readonly local_decls:string[];
  readonly shared_borrows:number[];
  constructor(mir:Mir<T>,private readonly root:HirId,private readonly arg_count=0){
    this.basic_blocks=mir.basic_blocks;
    this.source_scopes=mir.source_scopes;
    this.local_decls=mir.local_decls;
    this.shared_borrows=mir.shared_borrows;
  }
  source_info(location:Location):SourceInfo{
    return {scope:new Scope(location.scope,this.root),span:location.span};
  }
  args_iter(){
    const args:number[]=[];
    for(let i=1;i<=this.arg_count;i++)args.push(i);
    return args;
  }
}
export const START_BLOCK=0;
// Keep the storage dense. Native AOT can track these indexed reads
// independently of the arrays holding operands, basic blocks and fields.
export class IndexVec<I extends number,T> {
  private readonly data:T[]=[];
  constructor(readonly length:number,value:T){
    for(let i=0;i<length;i++)this.data.push(value);
  }
  get(i:I){
    if(i<0 || i>=this.length)throw RangeError("local index");
    return this.data.at(Number(i))!;
  }
  set(i:I,value:T){
    if(i<0 || i>=this.length)throw RangeError("local index");
    this.data.fill(value,i,i+1);
  }
  iter_enumerated(){return this.data.entries();}
  static from_elem<T>(value:T,source:string[]){return new IndexVec<number,T>(source.length,value);}
  static from_elem_n<T>(value:T,len:number){return new IndexVec<number,T>(len,value);}
}
export class DenseBitSet<I extends number> {
  private items=new Set<I>();
  constructor(private readonly limit=Infinity){}
  static new_empty<I extends number>(len:number){return new DenseBitSet<I>(len);}
  insert(n:I){
    if(n<0 || n>=this.limit)throw RangeError("bit index");
    if(this.items.has(n))return false;
    this.items.add(n);
    return true;
  }
  remove(n:I){this.items.delete(n);}
  drain(){
    const taken=this.items;
    if(taken.size)this.items=new Set<I>();
    return taken;
  }
}
export class Value {
  static get Uninit(){return Uninit;}
  constructor(readonly tag:"Uninit"|"Immediate"|"Aggregate",readonly imm:ImmTy|null,readonly fields:Value[]){}
  static Immediate(imm:ImmTy|null){
    return imm===null?Value.Uninit:new Value("Immediate",imm,[]);
  }
  static Aggregate(data:{fields:Value[],variant:0}){return new Value("Aggregate",null,data.fields);}
  project(projection:readonly PlaceElem<unknown>[]){
    let value:Value=this;
    for(const proj of projection){
      if(value.tag!=="Aggregate")return Value.Uninit;
      value=value.fields.at(proj.index)??Value.Uninit;
    }
    return value;
  }
}
const Uninit=new Value("Uninit",null,[]);
export enum PlaceContext { Store,Call,SharedBorrow }
export abstract class PlaceVisitor<T> {
  abstract visit_place(place:Place<T>,context:PlaceContext,loc:Location):void;
  visit_body(body:Body<T>){
    const root={scope:0,span:body.source_scopes[0].span};
    for(const local of body.shared_borrows)this.visit_place(Place.from(local),PlaceContext.SharedBorrow,root);
    for(const data of body.basic_blocks.raw){
      for(const stmt of data.statements){
        if(stmt.kind.tag==="Assign"){
          const [p]=stmt.kind.data;
          if(!(p instanceof LocalPlace))throw Error();
          this.visit_place(p,PlaceContext.Store,stmt.source_info);
        }
      }
      const term=data.terminator;
      if(term.kind.tag==="Call"){
        const p=term.kind.destination;
        if(!(p instanceof LocalPlace))throw TypeError();
        this.visit_place(p,PlaceContext.Call,term.source_info);
      }
    }
  }
}

export class InterpCx extends ScalarCx {
  // visit_const_operand can encounter a literal before a read of its value.
  private readonly constants=new Map<Const<unknown>,ImmTy>();
  eval_mir_constant(c:Const<unknown>,span:Span,promoted:null){
    if(typeof c.value!=="string")return null;
    const old=this.constants.get(c);
    if(old instanceof ImmTy)return old;
    const imm=ImmTy.constant(c.ty,c.value);
    if(imm)this.constants.set(c,imm);
    return imm;
  }
  layout_of(name:string){return layout_of(name);}
  read_immediate(v:ImmTy|null){return v instanceof ImmTy && v.overflow===null?v:null;}
  read_scalar(v:ImmTy){return v.to_scalar();}
  int_to_int_or_float(value:ImmTy,to:TyAndLayout){
    if(!to.ty.integer())throw TypeError("expected IntToInt");
    return ImmTy.from_int(value.scalar.int,to);
  }
}
export function successors<T>(terminator:Terminator<T>):number[]{
  const k=terminator.kind;
  switch(k.tag){
    case "SwitchInt":return k.targets.targets;
    case "Goto":case "Assert":return [k.target];
    case "Call":return k.target===null?[]:[k.target];
    default:return [];
  }
}
export enum AssertLintKind{ArithmeticOverflow,UnconditionalPanic}
export type ConstInt=string;
export type AssertKind=Assertion<ConstInt>;
// Use one shape for all four variants, just as for runtime assertions.
function assertion<const K,A,B,C,D>(tag:K,op:A,lhs:B,rhs:C,data:D){return {tag,op,lhs,rhs,data};}
export const AssertKind={
  Overflow(op:BinOp,lhs:ConstInt,rhs:ConstInt):AssertKind{return assertion("Overflow",overflowing_to_wrapping(op)??op,lhs,rhs,null);},
  OverflowNeg(data:ConstInt):AssertKind{return assertion("OverflowNeg",null,null,null,data);},
  DivisionByZero(data:ConstInt):AssertKind{return assertion("DivisionByZero",null,null,null,data);},
  RemainderByZero(data:ConstInt):AssertKind{return assertion("RemainderByZero",null,null,null,data);}
};
function message(kind:AssertKind){
  const template=String(fmt_assert_args(kind));
  const text=template.slice(1,template.indexOf('"',1));
  if(kind.tag!=="Overflow")return text.replace("{{}}",kind.data);
  if(kind.op===BinOp.Shl || kind.op===BinOp.Shr)return text.replace("{{}}",kind.rhs);
  return text.replace("{{}}",kind.lhs).replace("{{}}",kind.rhs);
}
type AssertLint={lint_kind:AssertLintKind,assert_kind:AssertKind,span:Span};
export class TyCtxt<T> {
  constructor(readonly debug_assertions=false){}
  debug_assert_eq(a:number,b:number){if(this.debug_assertions && a!==b)throw Error("unexpected propagation mode");}
  // Only the already resolved primitives and their checked result pairs
  // have scalar layouts here. Opaque ABI values remain unknown.
  layout_of(name:string){
    const tuple=name.startsWith("(") && name.endsWith(", bool)");
    const ty=layout_of(tuple?name.slice(1,-7):name).ty;
    if(!ty.width)return null;
    return {size:Math.max(1,ty.width/8)*(tuple?2:1)};
  }
  try_normalize_erasing_regions(c:Const<T>){
    return typeof c.value==="string" && layout_of(c.ty).ty.width?c:null;
  }
  emit_node_span_lint(lint:AssertLintKind,root:HirId,span:Span,details:AssertLint):never{
    const name=lint===AssertLintKind.ArithmeticOverflow?
      "arithmetic_overflow: this arithmetic operation will overflow":
      "unconditional_panic: this operation will panic at runtime";
    throw SyntaxError(name+" ("+message(details.assert_kind)+") at byte "+span.lo);
  }
}
export abstract class Visitor<T> {
  abstract visit_operand(op:Operand<T>,loc:Location):void;
  abstract visit_const_operand(c:ConstOperand<T>,loc:Location):void;
  abstract visit_assign(place:Place<T>,rvalue:Rvalue<T>,loc:Location):void;
  abstract visit_statement(stmt:Statement<T>,loc:Location):void;
  abstract visit_terminator(terminator:Terminator<T>,loc:Location):void;
  super_basic_block_data(block:number,data:BasicBlockData<T>){
    for(const stmt of data.statements)this.visit_statement(stmt,stmt.source_info);
    this.visit_terminator(data.terminator,data.terminator.source_info);
  }
  super_statement(stmt:Statement<T>,loc:Location){
    const k=stmt.kind;
    if(k.tag==="Assign"){
      const [p,v]=k.data;
      if(!(p instanceof LocalPlace))throw Error();
      if(!(v instanceof RvalueData))throw Error();
      this.visit_assign(p,v,loc);
    }
  }
  super_operand(op:Operand<T>,loc:Location){
    if(op instanceof Constant)this.visit_const_operand(op.data,loc);
  }
  super_assign(place:Place<T>,v:Rvalue<T>,loc:Location){
    switch(v.tag){
      case "Use":case "UnaryOp":case "Cast":this.visit_operand(v.operand,loc);break;
      case "BinaryOp": {
        const [l,r]=v.operands;
        this.visit_operand(l,loc);
        this.visit_operand(r,loc);
        break;
      }
      case "Aggregate": {
        const fields=v.operands;
        if(!(fields instanceof MirFields))throw TypeError();
        for(const operand of fields.raw)this.visit_operand(operand,loc);
      }
    }
  }
  super_terminator(t:Terminator<T>,loc:Location){
    const k=t.kind;
    switch(k.tag){
      case "Assert":this.visit_operand(k.cond,loc);break;
      case "SwitchInt":this.visit_operand(k.discr,loc);break;
      case "Call":
        this.visit_operand(k.func,loc);
        for(const arg of k.args)this.visit_operand(arg.node,loc);
    }
  }
}

import {Constant} from "./mir";
import type {Span,HirId} from "./thir";
import type * as mir from "../output/rustc_middle/src/mir/syntax.partial";
import {scalarType} from "./scalar";
export {Constant};
export {BinOp,UnOp,WithRetag,from_assign_op,type AssertMessage} from "../output/rustc_middle/src/mir/syntax.partial";
export {TerminatorKind,Rvalue,type FieldIdx,type Local,type SourceScope,SwitchTargets,StatementKind} from "./mir";
export {Statement} from "../output/rustc_middle/src/mir/statement.partial";
export {wrapping_to_overflowing} from "../output/rustc_middle/src/mir/statement.partial";
export {scalarType};
export type {Span,HirId,region,bool} from "./thir";

// Aggregate operands do not share a storage vector with THIR blocks.
export class IndexVec<I extends number,T>{
  readonly raw:T[]=[];
  push(value:T){return (this.raw.push(value)-1) as I;}
  get(i:I){if(i<0 || i>=this.raw.length)throw RangeError("aggregate field");return this.raw[i];}
}
export type Place<tcx>=mir.Place<tcx>;
export class LocalPlace<T>{
  constructor(readonly local:number,readonly projection:import("./mir").PlaceElem<T>[]){}
}
export const Place={
  from(local:number):Place<unknown>{return new LocalPlace(local,[]);},
  field<T>(place:Place<T>,index:number,ty:string):Place<T>{
    if(place.projection.length)throw Error("unexpected nested field");
    return new LocalPlace(place.local,[{tag:"Field",index,ty}]);
  }
};
export class PlaceBuilder<tcx>{
  constructor(readonly local:number){}
  static from<T>(index:number){return new PlaceBuilder<T>(index);}
  to_place(builder:unknown):Place<tcx>{return Place.from(this.local);}
}
export class Move<tcx>{
  readonly tag="Move";
  constructor(readonly data:Place<tcx>){}
}
export class Copy<tcx>{
  readonly tag="Copy";
  constructor(readonly data:Place<tcx>){}
}
export type Operand<tcx>=mir.Operand<tcx>;
export const Operand={
  Constant<T>(data:mir.ConstOperand<T>):Operand<T>{return new Constant(data);},
  Move<T>(data:Place<T>):Operand<T>{return new Move(data);},
  Copy<T>(data:Place<T>):Operand<T>{return new Copy(data);},
  const_from_scalar(ty:string,n:number,span:Span):Operand<unknown>{
    return new Constant({span,user_ty:null,const_:{ty,value:String(n)}});
  }
};
export function to_copy<T>(operand:Operand<T>):Operand<T>{
  return operand instanceof Move?new Copy(operand.data):operand;
}
export function place_ty<T>(place:Place<T>,decls:string[]):string{
  if(!(place instanceof LocalPlace))throw TypeError("expected a local place");
  if(place.projection.length)return place.projection[0].ty;
  const ty=decls.at(place.local);
  if(ty===undefined)throw RangeError("unknown MIR local");
  return ty;
}
export function operand_ty<T>(operand:Operand<T>,decls:string[]):string{
  if(operand instanceof Constant)return operand.data.const_.ty;
  if(operand instanceof Move)return place_ty(operand.data,decls);
  if(operand instanceof Copy)return place_ty(operand.data,decls);
  throw Error("invalid operand");
}
export const AggregateKind={Tuple:{tag:"Tuple" as const}};
export const CastKind={IntToInt:{tag:"IntToInt" as const}};
function assertion<const T,A,B,C,D>(tag:T,op:A,lhs:B,rhs:C,data:D){return {tag,op,lhs,rhs,data};}
export const AssertKind={
  Overflow<T>(op:mir.BinOp,lhs:Operand<T>,rhs:Operand<T>):mir.AssertMessage<T>{return assertion("Overflow",op,lhs,rhs,null);},
  OverflowNeg<T>(data:Operand<T>):mir.AssertMessage<T>{return assertion("OverflowNeg",null,null,null,data);},
  DivisionByZero<T>(data:Operand<T>):mir.AssertMessage<T>{return assertion("DivisionByZero",null,null,null,data);},
  RemainderByZero<T>(data:Operand<T>):mir.AssertMessage<T>{return assertion("RemainderByZero",null,null,null,data);}
};
export const Ty={
  new_tup(ty:string){return "("+ty+", bool)";},
  new_uint(ty:string){
    if(!scalarType(ty).signed())throw Error("expected signed integer");
    return "u"+ty.slice(1);
  }
};

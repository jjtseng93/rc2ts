import type {Span} from "./parse-compat";
import {TerminatorKind} from "./mir-terms";
import type {StatementKind as StmtKind,Rvalue as Value,Place,Operand,WithRetag,UnOp,BinOp,ConstOperand} from "../output/rustc_middle/src/mir/syntax.partial";
import type {BasicBlockData,SourceInfo} from "../output/rustc_middle/src/mir/mod.partial";
import {IndexVec} from "./thir";
import type {ByteSymbol} from "./format-bytes";
export {IndexVec};
export type {Place,ConstOperand};
export type FieldIdx=number;
export type {Span};
export type {Ty,UnrollAttr,Option,Box,bool} from "./thir";
export {TerminatorKind};
export type BasicBlock=number;
export type Local=number;
export type SourceScope=number;
export const OUTERMOST_SOURCE_SCOPE=0;
export type Spanned<T>={node:T,span:Span};
export type List<T>=readonly T[];
export type UserTypeAnnotationIndex=number;
export type PlaceElem<tcx>={tag:"Field",index:number,ty:string};
export class SwitchTargets{
  private constructor(readonly values:number[],readonly targets:BasicBlock[]){}
  static static_if(value:number,then:BasicBlock,else_:BasicBlock){return new SwitchTargets([value],[then,else_]);}
  target_for_value(value:bigint){
    for(let i=0;i<this.values.length;i++)if(BigInt(this.values[i])===value)return this.targets[i];
    return this.targets[this.values.length];
  }
  as_static_if():[number,BasicBlock,BasicBlock]{return [this.values[0],this.targets[0],this.targets[1]];}
}
export type Const<tcx>={ty:string,value:string|ByteSymbol|null};
export type StatementKind<tcx>=StmtKind<tcx>;
export const StatementKind={
  Assign<T>(data:[Place<T>,Value<T>]):StmtKind<T>{return {tag:"Assign",data};},
  StorageLive(data:number):StmtKind<unknown>{return {tag:"StorageLive",data};},
  StorageDead(data:number):StmtKind<unknown>{return {tag:"StorageDead",data};}
};
import type {Statement} from "../output/rustc_middle/src/mir/statement.partial";
export type {Statement};
export type Rvalue<tcx>=Value<tcx>;
export class RvalueData<const T,A,B,C,D,E,F>{
  constructor(readonly tag:T,readonly operand:A,readonly retag:B,readonly op:C,
    readonly operands:D,readonly kind:E,readonly ty:F){}
}
export const Rvalue={
  Use<T>(operand:Operand<T>,retag:WithRetag):Value<T>{return new RvalueData("Use",operand,retag,null,null,null,null);},
  Cast<T>(kind:{tag:"IntToInt"},operand:Operand<T>,ty:string):Value<T>{return new RvalueData("Cast",operand,null,null,null,kind,ty);},
  UnaryOp<T>(op:UnOp,operand:Operand<T>):Value<T>{return new RvalueData("UnaryOp",operand,null,op,null,null,null);},
  BinaryOp<T>(op:BinOp,operands:[Operand<T>,Operand<T>]):Value<T>{return new RvalueData("BinaryOp",null,null,op,operands,null,null);},
  Aggregate<T>(kind:{tag:"Tuple"},operands:IndexVec<FieldIdx,Operand<T>>):Value<T>{return new RvalueData("Aggregate",null,null,null,operands,kind,null);}
};
export class Constant<tcx>{
  readonly tag="Constant";
  constructor(readonly data:ConstOperand<tcx>){}
}
export type ThinVec<T>=T[];
export class ThinVecFactory{static new<T>():T[]{return [];}};
export const ThinVec=ThinVecFactory;
export type StmtDebugInfos<tcx>=never[];
export const StmtDebugInfos={default():never[]{return [];}};
export type Terminator<tcx>={source_info:SourceInfo,kind:TerminatorKind<tcx>};

type UnterminatedBlockData<tcx>={statements:Statement<tcx>[],is_cleanup:boolean};
export class UnterminatedBlockFactory{
  static new<tcx>(statements:Statement<tcx>[],is_cleanup:boolean){return {statements,is_cleanup};}
};
export const UnterminatedBlockData=UnterminatedBlockFactory;
export class Either<L,R>{
  private constructor(private l:L|null,private r:R|null){}
  static Left<L,R>(value:L){return new Either<L,R>(value,null);}
  static Right<L,R>(value:R){return new Either<L,R>(null,value);}
  replace(other:Either<L,R>){this.l=other.l;this.r=other.r;}
  is_left(){return this.l!==null;}
  is_right(){return this.r!==null;}
  as_ref(){return this;}
  as_mut(){return this;}
  left(){if(this.l===null)throw Error("unterminated block");return this.l;}
  right(){if(this.r===null)throw Error("already terminated");return this.r;}
}
export type CFGBlock<tcx>=Either<BasicBlockData<tcx>,UnterminatedBlockData<tcx>>;
export {arms} from "./compat";

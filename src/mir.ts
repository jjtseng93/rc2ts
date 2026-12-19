import type {Span} from "./parse-compat";
import type {TerminatorKind} from "../output/rustc_middle/src/mir/syntax.partial";
import type {BasicBlockData,SourceInfo} from "../output/rustc_middle/src/mir/mod.partial";
export {IndexVec} from "./thir";
export type {Span};
export type {UnrollAttr,Option,Box,bool} from "./thir";
export type {TerminatorKind};
export type BasicBlock=number;
export type Local=number;
export type SourceScope=number;
export const OUTERMOST_SOURCE_SCOPE=0;
export type Spanned<T>={node:T,span:Span};
export type List<T>=readonly T[];
export type UserTypeAnnotationIndex=number;
export type PlaceElem<tcx>=never;
export type Const<tcx>={ty:string,value:string|null};
export type Statement<tcx>=never;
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
  as_ref(){return this;}
  as_mut(){return this;}
  left(){if(this.l===null)throw Error("unterminated block");return this.l;}
  right(){if(this.r===null)throw Error("already terminated");return this.r;}
}
export type CFGBlock<tcx>=Either<BasicBlockData<tcx>,UnterminatedBlockData<tcx>>;
export {arms} from "./compat";

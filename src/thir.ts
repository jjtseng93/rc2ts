export type {Span} from "./parse-compat";
export type {HirId} from "./lowering-hir";
export type {Option,bool} from "./compat";
export * as hir from "./lowering-hir";
export type tcx=unknown;
export type Box<T>=T extends [infer E]?readonly E[]:T;
export type ThinVec<T>=T[];
export type UnrollAttr=never;
export type Pat<tcx>=never;
export type CanonicalUserType<tcx>=never;
export type FnSig<tcx>={inputs:readonly string[],output:string};
export type Ty<tcx>=string;
export type Id<Name extends string>=number & {readonly indexKind:Name};
export class IndexVec<I extends number,T>{
  readonly raw:T[]=[];
  static new<I extends number,T>(){return new IndexVec<I,T>();}
  push(d:T):I{
    const idx=this.raw.length;
    if(idx>0xffff_ff00)throw RangeError("IndexVec");
    this.raw.push(d);
    return idx as I;
  }
  get(i:I):T{
    const idx=Number(i);
    if(idx<0 || idx>=this.raw.length)throw RangeError("IndexVec");
    return this.raw[idx];
  }
}
export type FxIndexMap<K,V>=Map<K,V>;
export const FxIndexMap={default<K,V>(){return new Map<K,V>();}};
type BlockScope={local_id:import("./hir-id").ItemLocalId,data:number};
export declare namespace region {type Scope=BlockScope}
export const region={ScopeData:{Node:0},Scope(value:BlockScope){return value;}};
// Keep expression elements separate from other IndexVec instantiations for native inference.
export class ExprVec<I extends number,T>{
  readonly raw:T[]=[];
  static new<I extends number,T>(){return new ExprVec<I,T>();}
  push(d:T):I{
    const idx=this.raw.length;
    if(idx>0xffff_ff00)throw RangeError("ExprVec");
    this.raw.push(d);
    return idx as I;
  }
  get(i:I):T{
    const idx=Number(i);
    if(idx<0 || idx>=this.raw.length)throw RangeError("ExprVec");
    return this.raw[idx];
  }
}
export class StmtVec<I extends number,T>{
  readonly raw:T[]=[];
  static new<I extends number,T>(){return new StmtVec<I,T>();}
  push(d:T):I{
    const idx=this.raw.length;
    if(idx>0xffff_ff00)throw RangeError("StmtVec");
    this.raw.push(d);
    return idx as I;
  }
  get(i:I):T{
    const idx=Number(i);
    if(idx<0 || idx>=this.raw.length)throw RangeError("StmtVec");
    return this.raw[idx];
  }
}

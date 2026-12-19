export * from "./mir";
export {Statement} from "../output/rustc_middle/src/mir/statement.partial";
export {WithRetag} from "../output/rustc_middle/src/mir/syntax.partial";
export {BasicBlockData,SourceInfo} from "../output/rustc_middle/src/mir/mod.partial";
export class BlockVec<I extends number,T>{
  readonly raw:T[]=[];
  static new<I extends number,T>(){return new BlockVec<I,T>();}
  push(d:T):I{
    const idx=this.raw.length;
    if(idx>0xffff_ff00)throw RangeError("BlockVec");
    this.raw.push(d);
    return idx as I;
  }
  get(i:I):T{
    const idx=Number(i);
    if(idx<0 || idx>=this.raw.length)throw RangeError("BlockVec");
    return this.raw[idx];
  }
}
export class FinalVec<I extends number,T>{
  readonly raw:T[]=[];
  static new<I extends number,T>(){return new FinalVec<I,T>();}
  push(d:T):I{
    const idx=this.raw.length;
    if(idx>0xffff_ff00)throw RangeError("FinalVec");
    this.raw.push(d);
    return idx as I;
  }
  get(i:I):T{
    const idx=Number(i);
    if(idx<0 || idx>=this.raw.length)throw RangeError("FinalVec");
    return this.raw[idx];
  }
}

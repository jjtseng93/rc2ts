import {BasicBlock,type BasicBlockData} from "../output/rustc_mir_transform/src/patch.inputs";
export class Blocks<B extends BasicBlockData<unknown>> {
  changes=0;
  preserves=0;
  constructor(readonly values:B[]){}
  at(bb:BasicBlock){
    const a=this.values,i=Number(bb)>>>0;
    if(i>=a.length)throw RangeError("block");
    return a[i];
  }
  len(){return this.values.length;}
  iter_enumerated(){
    const pairs:[BasicBlock,B][]=[];
    for(let i=0;i<this.values.length;i++)pairs.push([BasicBlock.new(i),this.values[i]]);
    return pairs;
  }
  as_mut(){this.changes++;return this.values;}
  as_mut_preserves_cfg(){this.preserves++;return this.values;}
}

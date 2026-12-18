export {type Option,type bool,Some,None} from "./compat";
export type LocalDefId={local_def_index:number};
export const CRATE_DEF_ID:LocalDefId={local_def_index:0};
// rustc_index::newtype_index default for ItemLocalId.
export class ItemLocalId {
  static get ZERO(){return zero;}
  static get MAX(){return max;}
  static get INVALID(){return ItemLocalId.MAX;}
  constructor(private readonly value:number){
    if(!Number.isInteger(value)||value<0||value>0xffff_ff00)throw RangeError("ItemLocalId");
  }
  index(){return this.value;}
}
const zero=new ItemLocalId(0),max=new ItemLocalId(0xffff_ff00);
export function assert_eq(a:number,b:number){
  if(a!==b)throw Error("expected an owner HirId");
}

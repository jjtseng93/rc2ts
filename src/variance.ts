import {relate_args_invariantly,relate_args_with_variances} from "../output/rustc_type_ir/src/relate.partial";
import {Contravariant,Invariant as invariant,type Ty,type TypeRelation} from "./generic-types";
export type {Ty,TypeRelation};
export {Contravariant,relate_args_invariantly};
export class Variance {
  constructor(readonly kind:number){}
  xform(variance:number):Variance {
    if(this===Invariant||this===Bivariant)return this;
    if(variance===invariant)return Invariant;
    if(variance===Contravariant)return this===contra?covariant:contra;
    return this;
  }
}
export const Invariant=new Variance(invariant),Bivariant=new Variance(2);
const contra=new Variance(Contravariant),covariant=new Variance(3);
export function combine_ty_args(_infcx:TypeRelation,rel:TypeRelation,_a:Ty,_b:Ty,variances:number[],a:Ty[],b:Ty[],make:(args:Ty[])=>Ty){
  return make(relate_args_with_variances(rel,variances,a,b));
}

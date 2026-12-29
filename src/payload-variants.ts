const token=Symbol("variant");
type Values=readonly (number|null)[];
type Cases<V extends Values,K> = {[I in keyof V]:V[I] extends K? I:never}[number] extends infer I?
  I extends `${infer N extends number}` ? N:never : never;
type Fields<T>=T extends Payload<infer V>?V:never;
type Constructor<T>=new(key:typeof token,discriminant:number,op:Fields<T>[number])=>T;
export class Payload<V extends Values>{
  declare private readonly variants:V;
  constructor(key:typeof token,readonly discriminant:number,readonly op:V[number]){
    if(key!==token)throw TypeError("use a variant constructor");
  }
  eq(other:Payload<V>){return this.discriminant===other.discriminant&&this.op===other.op;}
  is<I extends Cases<V,number|null>>(index:I):this is this & {readonly op:V[I]}{
    return this.discriminant===index;
  }
  static at<T,const I extends Cases<Fields<T>,number>>(this:Constructor<T>,index:I){
    return (v:Fields<T>[I])=>new this(token,index,v);
  }
  static of<T,I extends Cases<Fields<T>,null>>(this:Constructor<T>,index:I){
    return new this(token,index,null);
  }
}

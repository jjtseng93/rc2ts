// Portable SIMD's value semantics do not require a particular native
// instruction set. Keep integer lanes exact throughout, including casts
// of f64 to i64 and unsigned indices outside the JS safe integer range.
import {f32,f64,floatCast} from "./host-floats";
import type {Lanes} from "./host-simd";
import {usize,type Word} from "./host-words";

export type Raw<T>={readonly value:T}|null;
export type RawMut<T>={value:T}|null;
export const ptr={null(){return null;},null_mut(){return null;}};
export const Mask={from_array(mask:boolean[]){return mask.slice();}};

function sameWidth(n:number,m:number){
  if(n!==m)throw RangeError("incompatible SIMD widths");
}
function lane(a:readonly bigint[],i:number){
  const x=a.at(i);
  if(typeof x!=="bigint")throw TypeError("invalid integer lane");
  return x;
}
function clamp(word:Word,value:bigint){
  return value<word.MIN?word.MIN:value>word.MAX?word.MAX:value;
}

class Integers{
  constructor(readonly word:Word,readonly lanes:bigint[]){}
  to_array(){return this.lanes.slice();}
  private binary(other:Integers,add:boolean){
    sameWidth(this.lanes.length,other.lanes.length);
    if(other.word!==this.word)throw TypeError("different SIMD element types");
    const out:bigint[]=[];
    for(let i=0;i<this.lanes.length;i++){
      const x=lane(this.lanes,i),y=lane(other.lanes,i);
      out.push(clamp(this.word,add?x+y:x-y));
    }
    return new Integers(this.word,out);
  }
  saturating_add(other:Integers){return this.binary(other,true);}
  saturating_sub(other:Integers){return this.binary(other,false);}
  private unary(abs:boolean){
    if(!this.word.signed)throw TypeError("expected signed SIMD elements");
    const out:bigint[]=[];
    for(let i=0;i<this.lanes.length;i++){
      const x=lane(this.lanes,i);
      out.push(abs&&x>=0n?x:clamp(this.word,-x));
    }
    return new Integers(this.word,out);
  }
  saturating_neg(){return this.unary(false);}
  saturating_abs(){return this.unary(true);}
  scatter(dest:BigInt64Array|BigUint64Array,indices:Integers){
    sameWidth(this.lanes.length,indices.lanes.length);
    if(indices.word!==usize)throw TypeError("expected usize indices");
    const end=BigInt(dest.length);
    for(let i=0;i<this.lanes.length;i++){
      const at=lane(indices.lanes,i);
      if(at<end)dest[Number(at)]=lane(this.lanes,i);
    }
  }
  scatter_select_ptr(ptrs:Simd<RawMut<bigint>,number>,mask:boolean[]){
    sameWidth(this.lanes.length,ptrs.lanes.length);
    sameWidth(this.lanes.length,mask.length);
    // Disabled lanes may be null. Multiple enabled writes to the same
    // local place must leave the value from the last enabled lane.
    for(let i=0;i<mask.length;i++)if(mask[i]){
      const dest=ptrs.lanes[i];
      if(!dest)throw TypeError("null pointer in active SIMD lane");
      dest.value=lane(this.lanes,i);
    }
  }
}

class IntegerType{
  constructor(private readonly word:Word,private readonly width:number){}
  from_array(values:readonly bigint[]){
    sameWidth(this.width,values.length);
    const lanes:bigint[]=[];
    for(const x of values)lanes.push(this.word.check(x));
    return new Integers(this.word,lanes);
  }
  splat(value:bigint){return new Integers(this.word,new Array<bigint>(this.width).fill(this.word.check(value)));}
  gather_or_default(values:readonly bigint[],indices:Integers){
    sameWidth(this.width,indices.lanes.length);
    if(indices.word!==usize)throw TypeError("expected usize indices");
    const end=BigInt(values.length),out:bigint[]=[];
    for(let i=0;i<this.width;i++){
      const at=lane(indices.lanes,i);
      out.push(at<end?lane(values,Number(at)):0n);
    }
    return new Integers(this.word,out);
  }
}

class Floats{
  constructor(readonly lanes:number[]){}
  cast(word:Word){
    const out:bigint[]=[];
    for(const x of this.lanes)out.push(floatCast(x,word));
    return new Integers(word,out);
  }
  to_array(){return this.lanes.slice();}
}
class FloatType{
  constructor(private readonly single:boolean,private readonly width:number){}
  from_array(values:readonly number[]){
    sameWidth(this.width,values.length);
    const out:number[]=[];
    for(const x of values)out.push(this.single?Math.fround(x):x);
    return new Floats(out);
  }
}

// The only pointer values admitted by the translator are null or the
// address of a scalar local. A shared slot captures repeated aliases.
export class Simd<T,N extends number>{
  private constructor(readonly lanes:Lanes<T,N>){}
  static int(word:Word,n:number){return new IntegerType(word,n);}
  static float(type:typeof f32|typeof f64,n:number){return new FloatType(type===f32,n);}
  static from_array<const T extends readonly unknown[]>(values:T){
    return new Simd<T[number],T["length"]>(values.slice() as Lanes<T[number],T["length"]>);
  }
  static gather_select_ptr(ptrs:Simd<Raw<bigint>,number>,mask:boolean[],fallback:Integers){
    sameWidth(ptrs.lanes.length,mask.length);
    sameWidth(ptrs.lanes.length,fallback.lanes.length);
    const out:bigint[]=[];
    for(let i=0;i<mask.length;i++)if(mask[i]){
      const source=ptrs.lanes[i];
      if(!source)throw TypeError("null pointer in active SIMD lane");
      out.push(source.value);
    }else out.push(lane(fallback.lanes,i));
    return new Integers(fallback.word,out);
  }
}

// Integer projections only need the bit width. They can be used without
// bringing in the MIR operations and their session-specific imports.
interface BitWidth { bits():number }
export class ScalarInt {
  readonly int:bigint;readonly float:number;
  constructor(int:bigint,float:number){this.int=BigInt(int);this.float=Number(float);}
  to_bool(){return !!this.int;}
  to_f32(){return this.float;}
  to_f64(){return this.float;}
  to_bits(size:BitWidth){return this.to_uint(size);}

  is_null(){return this.int===0n;}
  to_int(size:BitWidth){return BigInt.asIntN(size.bits(),this.int);}
  to_uint(size:BitWidth){return BigInt.asUintN(size.bits(),this.int);}
  static truncate_from_int(result:bigint,size:BitWidth):[bigint,boolean]{
    const x=BigInt.asIntN(size.bits(),result);
    return [x,BigInt(x)!==BigInt(result)];
  }
  static truncate_from_uint(result:bigint,size:BitWidth):[bigint,boolean]{
    const x=BigInt.asUintN(size.bits(),result);
    return [x,BigInt(x)!==BigInt(result)];
  }
}

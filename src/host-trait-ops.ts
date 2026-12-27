// A list of Rust integer types selects the implementations defined by
// one invocation. Resolve the width explicitly: a JS bigint by itself
// cannot distinguish signed, unsigned and pointer-sized Rust values.
export type Self=bigint;
export type Ty=`${"i"|"u"}${8|16|32|64|128|"size"}`;
class IntegerOps{
  private readonly types:Set<string>;
  constructor(names:string,readonly debug_assertions:0|1){
    this.types=new Set(names.split(" "));
  }
  private narrow(ty:Ty,x:Self){
    if(!this.types.has(ty))throw TypeError("trait not implemented for "+ty);
    const bits=ty.endsWith("size")?64:Number(ty.slice(1));
    return ty.startsWith("i")?BigInt.asIntN(bits,x):BigInt.asUintN(bits,x);
  }
  check(ty:Ty,x:Self){
    if(this.narrow(ty,x)!==x)throw RangeError("integer overflow for "+ty);
    return x;
  }
  wrapping_add(ty:Ty,x:Self,y:Self){return this.narrow(ty,x+y);}
  wrapping_sub(ty:Ty,x:Self,y:Self){return this.narrow(ty,x-y);}
  wrapping_mul(ty:Ty,x:Self,y:Self){return this.narrow(ty,x*y);}
}
export type Ops=IntegerOps;
export function Ops(types:string,debug:0|1){return new IntegerOps(types,debug);}

// repr(simd) floating lanes are stored in order. The generator verifies
// the scalar type, the fixed lane count and the target array layout.
export type Lanes<T,N extends number>=T[]&{readonly length:N};
type FloatVector<N extends number>={readonly lanes:Lanes<number,N>};
export function simd_transmute<N extends number>(value:FloatVector<N>){
  return value.lanes.slice() as Lanes<number,N>;
}

function extreme<N extends number>(a:FloatVector<N>,b:FloatVector<N>,minimum:boolean){
  const x=a.lanes,y=b.lanes;
  if(x.length!==y.length)throw RangeError("incompatible SIMD widths");
  const out:number[]=[];
  for(let i=0;i<x.length;i++){
    // *_number_nsz selects the numeric operand for a single NaN. Either
    // sign of zero is permitted on ties. Keep Math.min/max's signed zero.
    const u=x[i],v=y[i];
    out.push(Number.isNaN(u)?v:Number.isNaN(v)?u:minimum?Math.min(u,v):Math.max(u,v));
  }
  return out as Lanes<number,N>;
}

export function simd_minimum_number_nsz<N extends number>(a:FloatVector<N>,b:FloatVector<N>){
  return extreme(a,b,true);
}
export function simd_maximum_number_nsz<N extends number>(a:FloatVector<N>,b:FloatVector<N>){
  return extreme(a,b,false);
}

export function assert_lanes_eq<T extends number|bigint|boolean>(x:readonly T[],y:readonly T[]){
  if(x.length!==y.length)throw Error("assertion failed: different array lengths");
  for(let i=0;i<x.length;i++)if(x[i]!==y[i])throw Error("assertion failed: different values at lane "+i);
}

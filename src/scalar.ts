import {FloatTy,FloatTyImpl,IntTy,IntTyImpl,UintTy,UintTyImpl} from "../output/rustc_ast_ir/src/lib.partial";

// All current targets (aarch64 and x86_64) use 64-bit pointers.
export const pointer_width=64;
export class ScalarType {
  constructor(readonly tag:"Int"|"Uint"|"Float"|"Bool"|"Other",readonly value:number,width:number){this.width=Number(width);}
  readonly width:number;
  is_uint(v:UintTy){return this.tag==="Uint" && this.value===v;}
  is_int(v:IntTy){return this.tag==="Int" && this.value===v;}
  integer(){return this.tag==="Int" || this.tag==="Uint";}
  signed(){return this.tag==="Int";}
  floating(){return this.tag==="Float";}
}
const layouts=new Map<string,ScalarType>();
const other=new ScalarType("Other",0,0);
function register(){
  layouts.set("bool",new ScalarType("Bool",0,1));
  for(let t=IntTy.Isize;t<=IntTy.I128;t++){
    layouts.set(IntTyImpl.name_str(t),new ScalarType("Int",t,IntTyImpl.bit_width(t)??pointer_width));
  }
  for(let t=UintTy.Usize;t<=UintTy.U128;t++){
    layouts.set(UintTyImpl.name_str(t),new ScalarType("Uint",t,UintTyImpl.bit_width(t)??pointer_width));
  }
  for(const t of [FloatTy.F32,FloatTy.F64]){
    layouts.set(FloatTyImpl.name_str(t),new ScalarType("Float",t,FloatTyImpl.bit_width(t)));
  }
}
export function scalarType(name:string):ScalarType{
  if(!layouts.size)register();
  return layouts.get(name)??other;
}

export function floatValue(v:string,width:number){
  if(typeof v!=="string")throw TypeError("float literal");
  const x=Number(v);
  if(Number.isNaN(x))throw SyntaxError("invalid float literal "+v);
  if(width===64)return x;
  if(width!==32)throw RangeError("unsupported float width");
  // Number first rounds the decimal to f64. Only a value exactly midway
  // between adjacent f32 values can then round to the wrong neighbor.
  if(x>0 && x<2**128){
    const step=2**Math.max(-149,Math.floor(Math.log2(x))-23);
    if(x/step%1===0.5){
      const direction=compareMidpoint(v,x);
      return Math.fround(x+direction*step/4);
    }
  }
  return Math.fround(x);
}

// A midpoint is a multiple of 2^-150. Compare its exact decimal expansion
// with the literal, keeping the cost independent of the exponent's magnitude.
function compareMidpoint(v:string,x:number){
  const mid=String(BigInt(x*2**150)*5n**150n);
  const index=v.search(/[eE]/);
  const mantissa=index<0?v:v.slice(0,index);
  const exponent=index<0?0:Number(v.slice(index+1));
  const dot=mantissa.indexOf(".");
  const digits=mantissa.replace(".","").replace(/^0+/,"");
  const scale=exponent-(dot<0?0:mantissa.length-dot-1);
  const order=digits.length+scale-(mid.length-150);
  if(order!==0)return order<0?-1:1;
  const a=digits.replace(/0+$/,""),b=mid.replace(/0+$/,"");
  return a===b?0:a<b?-1:1;
}

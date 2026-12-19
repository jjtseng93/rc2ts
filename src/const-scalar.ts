import type {Span} from "./thir";
import {ScalarType,scalarType,floatValue} from "./scalar";
import {BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
export {BinOp,UnOp} from "../output/rustc_middle/src/mir/syntax.partial";
export {is_overflowing} from "../output/rustc_middle/src/mir/statement.partial";
export type bool=boolean;
export type Float=number;
// An operation with no defined result cannot be propagated.
export type InterpResult<T>=T|null;

type Arms<T>=(BinOp|BinOp[]|T)[];
export function match<T>(key:BinOp,arms:Arms<T>):T;
export function match<T>(key:BinOp,arms:Arms<T>,fallback:null):T|null;
export function match<T>(key:BinOp,arms:Arms<T>,fallback?:null):T|null{
  for(let i=0;i<arms.length;i+=2){
    const pat=arms[i];
    if(pat===key || Array.isArray(pat) && pat.includes(key))return arms[i+1] as T;
  }
  if(fallback===null)return null;
  throw TypeError("unsupported constant operator");
}

class Size {
  constructor(private readonly width:number){}
  bits(){return Number(this.width);}
  signed_int_min(){return -(1n<<BigInt(this.bits()-1));}
}
class Signedness {
  constructor(private readonly ty:ScalarType){}
  is_signed(){return this.ty.signed();}
}
class BackendRepr {
  constructor(private readonly ty:ScalarType){}
  signedness(){return new Signedness(this.ty);}
}
export class TyAndLayout {
  readonly size:Size;
  readonly backend_repr:BackendRepr;
  constructor(readonly ty:ScalarType){
    this.size=new Size(ty.width);
    this.backend_repr=new BackendRepr(ty);
  }
}
const layouts=new Map<string,TyAndLayout>();
export function layout_of(name:string){
  const old=layouts.get(name);
  if(old instanceof TyAndLayout)return old;
  const layout=new TyAndLayout(scalarType(name));
  if(layout.ty.width)layouts.set(name,layout);
  return layout;
}
export class TypeContext {
  readonly bool=layout_of("bool");
  adjust_nan(value:number,inputs:readonly number[]){
    if(!Number.isNaN(value))return value;
    for(const input of inputs)if(Number.isNaN(input))return input;
    return NaN;
  }
}

// BigInt keeps the full intermediate even for 128-bit multiplication.
// Truncate once at the i128/u128 boundary and again at the MIR width.
class IntegerFn {
  constructor(readonly op:BinOp,readonly signed:boolean){}
  compare(l:bigint,r:bigint){
    switch(this.op){
      case BinOp.Lt:return l<r;
      case BinOp.Le:return l<=r;
      case BinOp.Gt:return l>r;
      case BinOp.Ge:return l>=r;
      default:throw TypeError();
    }
  }
  apply(l:bigint,r:bigint):[bigint,boolean]{
    let full:bigint;
    switch(this.op){
      case BinOp.Add:full=l+r;break;
      case BinOp.Sub:full=l-r;break;
      case BinOp.Mul:full=l*r;break;
      case BinOp.Div:full=l/r;break;
      case BinOp.Rem:full=l%r;break;
      default:throw TypeError();
    }
    const result=this.signed?BigInt.asIntN(128,full):BigInt.asUintN(128,full);
    return [result,full!==result];
  }
}
class IntegerOps {
  readonly lt=new IntegerFn(BinOp.Lt,true);
  readonly le=new IntegerFn(BinOp.Le,true);
  readonly gt=new IntegerFn(BinOp.Gt,true);
  readonly ge=new IntegerFn(BinOp.Ge,true);
  readonly overflowing_add:IntegerFn;
  readonly overflowing_sub:IntegerFn;
  readonly overflowing_mul:IntegerFn;
  readonly overflowing_div:IntegerFn;
  readonly overflowing_rem:IntegerFn;
  constructor(signed:boolean){
    this.overflowing_add=new IntegerFn(BinOp.Add,signed);
    this.overflowing_sub=new IntegerFn(BinOp.Sub,signed);
    this.overflowing_mul=new IntegerFn(BinOp.Mul,signed);
    this.overflowing_div=new IntegerFn(BinOp.Div,signed);
    this.overflowing_rem=new IntegerFn(BinOp.Rem,signed);
  }
  rem_euclid(n:bigint,d:bigint){const r=n%d;return r<0n?r+d:r;}
  checked_shl(l:bigint,n:bigint){if(n<0n || n>=128n)throw RangeError();return l<<n;}
  checked_shr(l:bigint,n:bigint){if(n<0n || n>=128n)throw RangeError();return l>>n;}
  wrapping_neg(n:bigint){return BigInt.asIntN(128,-n);}
}
export const i128=new IntegerOps(true);
export const u128=new IntegerOps(false);

export class ScalarInt {
  readonly int:bigint;readonly float:number;
  constructor(int:bigint,float:number){this.int=BigInt(int);this.float=Number(float);}
  to_bool(){return !!this.int;}
  to_f32(){return this.float;}
  to_f64(){return this.float;}
  to_bits(size:Size){return this.to_uint(size);}

  is_null(){return this.int===0n;}
  to_int(size:Size){return BigInt.asIntN(size.bits(),this.int);}
  to_uint(size:Size){return BigInt.asUintN(size.bits(),this.int);}
  static truncate_from_int(result:bigint,size:Size):[bigint,bool]{
    const x=BigInt.asIntN(size.bits(),result);
    return [x,BigInt(x)!==BigInt(result)];
  }
  static truncate_from_uint(result:bigint,size:Size):[bigint,bool]{
    const x=BigInt.asUintN(size.bits(),result);
    return [x,BigInt(x)!==BigInt(result)];
  }
}
export class ImmTy {
  private constructor(readonly layout:TyAndLayout,readonly scalar:ScalarInt,readonly overflow:bool|null){}
  static constant(name:string,value:string):ImmTy|null{
    const layout=layout_of(name);
    if(layout.ty.integer())return ImmTy.from_int(BigInt(value),layout);
    if(layout.ty.floating())return ImmTy.from_scalar(floatValue(value,layout.ty.width),layout);
    if(layout.ty.tag==="Bool")return ImmTy.from_bool(value==="true");
    return null;
  }
  static from_bool(x:bool,tcx?:TypeContext){return new ImmTy(tcx?tcx.bool:layout_of("bool"),new ScalarInt(x?1n:0n,0),null);}
  static from_scalar(x:number,layout:TyAndLayout){return new ImmTy(layout,new ScalarInt(0n,layout.ty.width===32?Math.fround(x):x),null);}
  static from_scalar_int(x:bigint,layout:TyAndLayout){return new ImmTy(layout,new ScalarInt(x,0),null);}
  static from_int(x:bigint,layout:TyAndLayout){
    return ImmTy.from_scalar_int(layout.ty.signed()?BigInt.asIntN(layout.ty.width,x):BigInt.asUintN(layout.ty.width,x),layout);
  }
  static from_uint(x:bigint,layout:TyAndLayout){return ImmTy.from_int(x,layout);}
  static from_pair(res:ImmTy,overflow:ImmTy){return new ImmTy(res.layout,res.scalar,overflow.to_bool());}
  to_pair():[ImmTy,ImmTy]{
    if(this.overflow===null)throw TypeError("expected checked arithmetic");
    return [new ImmTy(this.layout,this.scalar,null),ImmTy.from_bool(this.overflow)];
  }
  to_scalar(){return this.scalar;}
  to_const_int(){return String(this.scalar.int);}
  to_scalar_int():ScalarInt{return this.scalar;}
  to_bool(){return this.scalar.to_bool();}
}

export class Base {
  readonly tcx=new TypeContext();
  constructor(private readonly span:Span|null=null){}
  cur_span(){return this.span;}
}
function debug(value:unknown):string{
  if(value instanceof ImmTy)return debug(value.scalar);
  if(value instanceof ScalarInt)return String(value.int);
  if(value instanceof ScalarType)return value.tag+"("+value.width+")";
  return String(value);
}
export function span_bug(span:Span|null,pattern:string,...args:unknown[]):never{
  let i=0;
  const text=pattern.replace(/\{[^{}]*\}/g,()=>debug(args[i++]));
  throw TypeError(span?text+" at byte "+span.lo:text);
}
export function assert_eq(left:ScalarType,right:ScalarType){
  if(left!==right)span_bug(null,"incompatible scalar layouts {} and {}",left,right);
}
export function assert(ok:bool,pattern:string,left:ScalarType,op:BinOp,right:ScalarType){
  if(!ok)span_bug(null,pattern,left,op,right);
}

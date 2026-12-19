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

export {floatValue} from "./float-literal";

export class Signature {constructor(readonly inputs:string[],readonly output:string){}}

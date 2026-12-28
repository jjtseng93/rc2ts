// A closed expression language for immutable u8, tuple-newtype and unit
// values. A cell has one of three disjoint ranges. Pattern operands are
// negative, so a constructor can be used on either side of a let binding.
export type expr=number;
const BASE=256,UNIT=2*BASE,FIELD=8,REF=2;
export const _=0,__=-1,bind=-2,rest=-3;
export function ref(p:number){return p-REF;}
export function u8(n=0){
  if(!Number.isInteger(n)||n<0||n>=BASE)throw RangeError("expected u8");
  return n;
}
export function struct(field?:typeof u8){
  return (n=0)=>!field?UNIT:n<0?n-FIELD:BASE+u8(n);
}
class Input {
  constructor(readonly items:number[],readonly borrowed=false){}
}
export function $ref(value:Input){return new Input(value.items,true);}
export function array(element:(x:expr)=>number){
  return (...xs:expr[])=>new Input(xs.map(element));
}
type Constructor=typeof u8;
export type ty=[Constructor,number?,boolean?];
export function $static([kind,length]:ty):ty{return [kind,length,true];}
export type ident=[(...xs:expr[])=>Input,Constructor];
export type tt=(...args:ident)=>void;
// Only a function transcriber with a type-checked parameter list can be
// registered here. The translator verifies the matcher and macro arguments.
export function macro_rules<T extends (...args:never[])=>unknown>(rule:T):T {
  if(typeof rule!=="function")throw TypeError("expected a transcriber");
  return rule;
}
export function assert_eq<T>(a:T,b:T){
  if(!Bun.deepEquals(a,b))throw Error("assertion failed: values differ");
}

// Compile the single selected binding to a byte range. Constant evaluation
// performs an indexed read, while ordinary execution uses Array.slice.
// References are immutable, with their static lifetime checked by the caller.
export function $let(pattern:number[],input:Input,binding:number){
  const items=input.items;
  let pos=0,start=-1,end=0,borrowed=input.borrowed,slice=false,field=false;
  let spread=false;
  for(let i=0;i<pattern.length;i++){
    const p=pattern[i],isRest=p%2!==0;
    const from=pos;
    if(isRest){
      if(spread||items.length<pattern.length-1)throw Error("invalid subslice");
      spread=true;
      pos+=items.length-pattern.length+1;
    }else pos++;
    if(p===_||p===__)continue;
    const projection=p<=-FIELD,operand=projection?p+FIELD:p,byRef=operand<=binding-REF;
    if(start!==-1||operand+(byRef?REF:0)+(isRest?1:0)!==binding||projection&&isRest)
      throw Error("invalid binding");
    start=from;end=pos;borrowed||=byRef;slice=isRest;field=projection;
  }
  if(pos!==items.length||start===-1)throw Error("irrefutable slice pattern required");
  return (expected?:ty)=>{
    if(expected){
      const [kind,length,isRef]=expected;
      if(!!isRef!==borrowed||(length!==undefined)!==slice||slice&&length!==end-start||
        (kind===u8)!==field)throw Error("wrong slice result type");
      const out:number[]=[];
      for(let i=start;i<end;i++)out.push(field?u8(items[i]-BASE):items[i]);
      return out;
    }
    const value=items.slice(start,end);
    return field?value.map(v=>u8(v-BASE)):value;
  };
}
export * from "./host-ranges";

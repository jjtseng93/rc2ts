import {$rustError} from "./std-checked";

// JS masks number shifts to five bits and reverses the direction of a
// negative bigint shift. Rust's checked operations reject both cases.
export function shiftCount(value:number|bigint,width:number,left:boolean){
  const n=Number(value);
  if(!Number.isInteger(n)||n<0||n>=width)
    throw $rustError(left?"attempt to shift left with overflow":"attempt to shift right with overflow");
  return n;
}

// Rust checks MIN / -1 and MIN % -1 even without overflow checks.
// JS can also produce negative zero for either number operation.
export function divInt(a:number,b:number,min?:number){
  if(b===0)throw $rustError("attempt to divide by zero");
  if(b===-1&&typeof min==="number"&&a===min)throw $rustError("attempt to divide with overflow");
  return Math.trunc(a/b)||0;
}
export function remInt(a:number,b:number,min?:number){
  if(b===0)throw $rustError("attempt to calculate the remainder with a divisor of zero");
  if(b===-1&&typeof min==="number"&&a===min)throw $rustError("attempt to calculate the remainder with overflow");
  return a%b||0;
}
export function divBig(a:bigint,b:bigint,min?:bigint){
  if(b===0n)throw $rustError("attempt to divide by zero");
  if(b===-1n&&typeof min==="bigint"&&a===min)throw $rustError("attempt to divide with overflow");
  return a/b;
}
export function remBig(a:bigint,b:bigint,min?:bigint){
  if(b===0n)throw $rustError("attempt to calculate the remainder with a divisor of zero");
  if(b===-1n&&typeof min==="bigint"&&a===min)throw $rustError("attempt to calculate the remainder with overflow");
  return a%b;
}

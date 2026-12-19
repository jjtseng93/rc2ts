export type {usize,Option,char,bool,str,u16} from "./compat";
export type Vec<T>=T[];
export type Range<T>={start:T,end:T};
export class InputChar { constructor(readonly r:Range<number>,readonly idx:number,readonly ch:string){} }

import {utf8} from "./parse-compat";
export function slice(input:string,start:number,end=Buffer.byteLength(input)){return utf8(input,Number(start),Number(end));}
export function same(a:Range<number>|undefined,b:Range<number>){
  return a!==undefined && Number(a.start)===b.start && Number(a.end)===b.end;
}
export * as rustc_lexer from "../output/rustc_lexer/src/lib.partial";

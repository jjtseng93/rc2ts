import {LitKind,type LitKindValue} from "../output/rustc_ast/src/token.partial";
export {Lit} from "../output/rustc_ast/src/token.partial";
export const Str=LitKind.Str;
export function is_raw(kind:LitKindValue):kind is Extract<LitKindValue,{tag:LitKind.StrRaw}>{
  return typeof kind==="object" && kind.tag===LitKind.StrRaw;
}
export function may_have_suffix(kind:LitKindValue){
  return kind===LitKind.Integer || kind===LitKind.Float;
}
export function descr(kind:LitKindValue){
  return kind===Str || is_raw(kind)?"string":"literal";
}
export const Bool=LitKind.Bool,Integer=LitKind.Integer,Float=LitKind.Float;

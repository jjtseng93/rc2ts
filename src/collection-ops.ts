// Bind x to one whole operand. The translated arms identify the chosen
// operand explicitly, so no enum payload or source span is reconstructed.
type Tag={readonly kind:string};
type Binding={readonly pattern:Tag};
export function x(pattern: Tag):Binding{return {pattern};}
export const _=null;
type Pattern=Binding|Tag|typeof x|null;
function accepts(value:Tag,p:Pattern){
  return !p||typeof p==="function"||value.kind===("pattern" in p?p.pattern.kind:p.kind);
}
export function matches(value:Tag,...cases:Tag[]){
  for(const p of cases)if(p.kind===value.kind)return true;
  return false;
}
export function match<T extends Tag>(a:T,b:T,...arms:[Pattern,Pattern,typeof x][]){
  for(const [l,r,out] of arms){
    if(!accepts(a,l)||!accepts(b,r))continue;
    const left=l===out||(l!==null&&"pattern" in l);
    return left?a:b;
  }
  throw Error("unreachable enum pair");
}
// A typed impl expression returns an explicit dictionary, with no global
// registry or prototype writes. The associated Output must be Self.
interface Witness<T>{trait:string,receiver:object,output?:T}
export function impl<T extends object>(proof:Witness<T>,value:T):T {
    if("Output" in value&&value.Output!==proof.receiver)throw Error("operator output");
    return value;
}
type Ref<T>={v:T};
export namespace ops {
  export type Enum<X>={[K in keyof X]:{readonly kind:K}&(X[K] extends null?{}:Readonly<X[K]>)}[keyof X];
  export interface And<T>{Output:object;bitand(self:T,other:T):T}
  export interface Or<T>{Output:object;bitor(self:T,other:T):T}
  export interface AndAssign<T>{bitand_assign(self:Ref<T>,other:T):void}
  export interface OrAssign<T>{bitor_assign(self:Ref<T>,other:T):void}
  export class BitAnd {static for<T>(receiver:{readonly type?:T}):Witness<And<T>> { return {trait:"BitAnd",receiver}}}
  export class BitOr {static for<T>(receiver:{readonly type?:T}):Witness<Or<T>> { return {trait:"BitOr",receiver}}}
  export class BitAndAssign {static for<T>(receiver:{readonly type?:T}):Witness<AndAssign<T>> { return {trait:"BitAndAssign",receiver}}}
  export class BitOrAssign {static for<T>(receiver:{readonly type?:T}):Witness<OrAssign<T>> { return {trait:"BitOrAssign",receiver}}}
}

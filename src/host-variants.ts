import type {fmt} from "./compat";

// A common physical shape keeps heterogeneous enum arrays monomorphic.
// Keep nested enums in their own slot so a payload can never be confused
// with its wrapper. The public type exposes only initialized fields.
type Cases=Record<string,unknown[]>;
export type Variant<F extends Cases,N extends keyof F=never>={
  [K in keyof F]: F[K] extends [] ? {readonly tag:K} :
    F[K] extends [infer A] ? K extends N ? {readonly tag:K; readonly nested:A}
      : {readonly tag:K; readonly data:A}
    : {readonly tag:K; readonly data:F[K][0]; readonly other:F[K][1]}
}[keyof F] & {readonly $shape?:F};
export function variant<K extends string,A,B,N>(tag:K,data:A,other:B,nested:N){
  return {tag,data,other,nested};
}
export type Arms<V extends {readonly $shape?:Cases},R,F extends Cases=NonNullable<V["$shape"]>>={
  [K in keyof F]:(...args:F[K])=>R
};
interface Debug {fmt(f:fmt.Formatter):fmt.Result}
export interface DebugPayload<Name extends string,Args extends unknown[]=[]> extends Debug{
  readonly rust_type:Name;
  readonly rust_parameters?:Args;
}

// The translator has checked that each field is a simple named Debug
// capture. A failing writer or nested Debug must stop all subsequent writes.
export function write_fields(f:fmt.Formatter,text:string,...data:Debug[]):fmt.Result{
  let i=0;
  for(const value of data){
    const j=text.indexOf("{",i);
    if(j<0)throw Error("missing debug argument");
    if(j>i){const result=f.write_str(text.slice(i,j));if(!result.ok)return result;}
    const result=value.fmt(f);
    if(!result.ok)return result;
    i=text.indexOf("}",j)+1;
  }
  return i<text.length||i===0?f.write_str(text.slice(i)):{ok:true,value:undefined};
}

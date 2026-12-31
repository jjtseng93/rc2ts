import {panic} from "./std-panic";

// The builder parameter remains part of the Rust alias. It has no runtime
// storage in a native Map or Set. Choosing which Rust keys are compatible
// with native identity still belongs to the consumer of the collection.
export interface Hasher {
  finish(): bigint;
  write(bytes: readonly number[]): void;
}
export type BuildHasherDefault<H extends Hasher> = {build_hasher(): H};
declare const builder:unique symbol;
type Build<S> = {readonly [builder]?: S};
export type HashMap<K,V,S> = Map<K,V> & Build<S>;
export type HashSet<V,S> = Set<V> & Build<S>;
export type IndexMap<K,V,S> = HashMap<K,V,S>;
export namespace indexmap {
  export type IndexMap<K,V,S> = HashMap<K,V,S>;
}

export function unimplemented(message?:string):never{
  return panic("not implemented"+(message===undefined?"":": "+message));
}

export function debug_assert_eq(a:bigint|number|boolean,b:bigint|number|boolean,message?:string){
  if(a!==b)panic(message??"assertion failed: values differ");
}

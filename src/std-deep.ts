export function assert_eq<T>(a:T,b:T){
  if(!Bun.deepEquals(a,b))throw Error("assertion failed: left == right");
}

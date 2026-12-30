// Panic only when an assertion is executed. Importing a library must
// not invoke its inline test suite.
export function assert(condition:boolean){
    if(!condition)throw Error("assertion failed");
}
export function assert_eq<T>(left:T,right:T){
    if(!Bun.deepEquals(left,right))throw Error("assertion failed: left == right");
}

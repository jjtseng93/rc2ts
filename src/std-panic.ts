// Identify only Rust panics. A failed JS import, TypeError or an arbitrary
// exception with matching text cannot satisfy a #[should_panic] test.
const panics=new WeakMap<object,string>();
function raise(error:Error,message:string):never{
  panics.set(error,message);
  throw error;
}
export function panic(message:string):never{
  return raise(Error(message),message);
}
export function rangePanic(message:string):never{
  return raise(new RangeError(message),message);
}
export function expect_panic(...args:[]|[unknown,string?]){
  if(args.length){
    const [e,expected]=args;
    if(e instanceof Error&&panics.has(e)&&(expected===undefined||String(panics.get(e)).includes(expected)))return;
    throw e;
  }
  throw Error("test did not panic as expected");
}
export function should_panic(check:()=>void,expected?:string){
  try{check();}catch(e){return expect_panic(e,expected);}
  expect_panic();
}

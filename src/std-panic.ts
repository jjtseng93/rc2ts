// Identify only Rust panics. A failed JS import, TypeError or an arbitrary
// exception with matching text cannot satisfy a #[should_panic] test.
import {$rustError,$rustPanics} from "./std-checked";
export function panic(message:string):never{
  throw $rustError(message);
}
export function rangePanic(message:string):never{
  throw $rustError(message,true);
}
export function expect_panic(...args:[]|[unknown,string?]){
  if(args.length){
    const [e,expected]=args;
    if(e instanceof Error&&$rustPanics.has(e)&&(expected===undefined||String($rustPanics.get(e)).includes(expected)))return;
    throw e;
  }
  throw Error("test did not panic as expected");
}
export function should_panic(check:()=>void,expected?:string){
  try{check();}catch(e){return expect_panic(e,expected);}
  expect_panic();
}

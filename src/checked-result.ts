import type {Result,Option} from "./compat";
export class CheckedResult<T,E>{
  private readonly output:Option<T>;
  constructor(readonly result:Result<T,E>){this.output=result.ok?result.value:null;}
  is_ok(){return this.result.ok;}
  ok(){return this.output;}
  err():Option<E>{return this.result.ok?null:this.result.error;}
}

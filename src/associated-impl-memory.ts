// A caller instantiating a generic Rust item supplies layout facts that
// disappear at JS type erasure. Unknown is not equivalent to no drop.
export class mem<T> {
  declare private readonly $type:(value:T)=>T;
  readonly #drop:boolean;
  constructor(needsDrop:boolean){
    if(typeof needsDrop!=="boolean")throw TypeError("missing needs_drop information");
    this.#drop=needsDrop;
  }
  static replace<T>(place:{value:T},next:T){
    const old=place.value;
    place.value=next;
    return old;
  }
  needs_drop(){return this.#drop;}
}

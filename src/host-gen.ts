// Rust next() returns Option<T>. Use the native JS iterator protocol so
// each call resumes one yield, even on Bun AOT where reading .next on a
// generator directly currently produces a builtin-property cause.
export interface Iterator<T>{next():T|null;}

class Gen<T extends {}> implements Iterator<T>{
  readonly #input:Generator<T,void,unknown>;
  constructor(input:Generator<T,void,unknown>){
    // Single-element destructuring normally calls IteratorClose. Only the
    // fresh generator owned by this adapter may suppress that early return.
    // The prototype stays intact. The emitter excludes Drop/cleanup scopes
    // and payloads that could collide with the None representation.
    Object.defineProperty(input,"return",{value:undefined});
    this.#input=input;
  }
  next(){
    const [item]=this.#input;
    return item??null;
  }
}
export function gen<T extends {}>(factory:()=>Generator<T,void,unknown>):Iterator<T>{
  return new Gen(factory());
}

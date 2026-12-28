// These two data constructors are shared by the scalar MIR path and
// projected builder extension methods. Type imports never load the CLI.
import type {BasicBlock,PlaceElem} from "./mir";
export type BlockAnd<T>={block:BasicBlock,value:T};
export const BlockAnd={
  and<T>(block:BasicBlock,value:T):BlockAnd<T>{return {block,value};},
  unit(block:BasicBlock):BlockAnd<void>{return {block,value:undefined};}
};
export class LocalPlace<T,E=PlaceElem<T>>{
  constructor(readonly local:number,readonly projection:readonly E[]){}
  static from(local:number){return new LocalPlace<unknown>(local,[]);}
  index(){return this.local;}
}

// Keep the two unary continuation sites separate without evaluating
// either closure eagerly. A Rust FnOnce is consumed even if it throws.
type Call<T,R>=(arg:T)=>R;
export function FnOnce<T,R>(invoke:{method:Call<T,R>}|{direct:Call<T,R>}):Call<T,R>{
    let pending=true;
    return arg=>{
        if(!pending)throw Error("already called");
        pending=false;
        return "method" in invoke?invoke.method(arg):invoke.direct(arg);
    };
}

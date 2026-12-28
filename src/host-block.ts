// These two data constructors are shared by the scalar MIR path and
// projected builder extension methods. Type imports never load the CLI.
import type {BasicBlock,PlaceElem} from "./mir";
export class BlockAnd<T>{
  constructor(readonly block:BasicBlock,readonly value:T){}
  static and<T>(block:BasicBlock,value:T):BlockAnd<T>{return new BlockAnd(block,value);}
  static unit(block:BasicBlock):BlockAnd<void>{return new BlockAnd(block,undefined);}
}
export class LocalPlace<T,E=PlaceElem<T>>{
  constructor(readonly local:number,readonly projection:readonly E[]){}
  static from(local:number){return new LocalPlace<unknown>(local,[]);}
  index(){return this.local;}
}

// Keep distinct unary continuation sites separate without evaluating
// any closure eagerly. A Rust FnOnce is consumed even if it throws.
type Call<T,R>=(arg:T)=>R;
export function FnOnce<T,R>(invoke:{method:Call<T,R>}|{direct:Call<T,R>}|{temporary:Call<T,R>}|{stmt:Call<T,R>}|{tail:Call<T,R>}|{body:Call<T,R>}):Call<T,R>{
    let pending=true;
    return arg=>{
        if(!pending)throw Error("already called");
        pending=false;
        return "method" in invoke?invoke.method(arg):"direct" in invoke?invoke.direct(arg):"temporary" in invoke?invoke.temporary(arg):"stmt" in invoke?invoke.stmt(arg):"tail" in invoke?invoke.tail(arg):invoke.body(arg);
    };
}

export function ScopeOnce<T,R>(invoke:{outer:Call<T,R>}|{statement:Call<T,R>}|{fallible:Call<T,R>}|{initialized:Call<T,R>}|{declared:Call<T,R>}):Call<T,R>{
    return FnOnce({body:arg=>{
        return "outer" in invoke?invoke.outer(arg):"statement" in invoke?invoke.statement(arg):"fallible" in invoke?invoke.fallible(arg):"initialized" in invoke?invoke.initialized(arg):invoke.declared(arg);
    }});
}

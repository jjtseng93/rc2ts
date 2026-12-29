// getopts has already collected the argument strings. A caller can supply
// any matching options record, without enabling additional switches in CLI.
export {type fmt,FxHashSet,type Option,None,Some,type Vec,type str,type bool} from "./compat";
export {EarlyDiagCtxt, UnstableOptions} from "./host-diagnostics";
export {OutFileName} from "./session";
import type {CodegenOptions as Options} from "./session";
export type CodegenOptions=Pick<Options,"target_cpu"|"target_feature">;
export type String=string;
export declare namespace getopts {
  interface Matches {
    opt_str(name:string):string|null;
    opt_strs(name:string):string[];
  }
}

// Path equality in std::path compares components. Initial "." is a
// component but interior dots and redundant slashes are skipped. ".."
// remains literal: resolving it here would follow symlinks incorrectly.
export function path_key(path:string){
  const pieces=path.split("/");
  let key=path.startsWith("/")?"/":pieces[0]==="."?".":"";
  for(const piece of pieces){
    if(!piece||piece===".")continue;
    key+=(key&&key!=="/"?"/":"")+piece;
  }
  return key;
}

// Use a separate callback slot for strings. Sharing the allocation used
// by the builtin feature index mixes independent initializer return types.
export class LazyLock<T extends string> {
    private value:T|undefined;
    private constructor(private init:(()=>T)|undefined){}
    static new<T extends string>(init:()=>T){return new LazyLock(init);}
    force(){
        if(this.value!==undefined)return this.value;
        const next=this.init;
        if(!next)throw Error("LazyLock instance has previously been poisoned");
        this.init=undefined;
        return this.value=next();
    }
}

// A zero-cost nominal domain for each derived enum. Only the generator
// issues ordinals, in verified declaration order.
declare const discriminant:unique symbol;
export type Ordinal<T extends string>=number & {readonly [discriminant]:T};
export function ordinal<T extends string>(value:number){return value as Ordinal<T>;}

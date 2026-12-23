import {impl} from "../output/rustc_codegen_ssa/src/mir/coverageinfo";
import type {BuilderMethods,FunctionCx} from "../output/rustc_codegen_ssa/src/mir/@coverageinfo";
import type {SourceScope} from "../output/rustc_middle/src/mir/mod.SourceScope.input";
import type {CoverageKind} from "../output/rustc_middle/src/mir/coverage.CoverageKind.input";

type Builder=BuilderMethods<"a","tcx">;
type Context=FunctionCx<"a","tcx",Builder>;
type Instance=Context["instance"];
type Scopes=Context["mir"]["source_scopes"];
const root={} as Instance,entered={} as Instance,transformed={} as Instance;
const source_scopes={} as Scopes;
const direct={} as CoverageKind,indirect={} as CoverageKind;
let fromCaller=false,reads=0,queries=0,transforms=0;
const cx:Context={
  mir:{source_scopes},
  get instance(){reads++;return root;},
  monomorphize(value){
    if(value!==entered)throw Error("wrong inlined instance");
    transforms++;
    return transformed;
  }
};
const scope:SourceScope={
  inlined_instance<T>(scopes:Parameters<SourceScope["inlined_instance"]>[0]){
    if(scopes!==source_scopes)throw Error("shared slice identity");
    queries++;
    return fromCaller?entered as unknown as import("../output/rustc_middle/src/ty/instance.Instance.input").Instance<T>:null;
  }
};
const builder:Builder={
  add_coverage(instance,kind){
    console.log(instance===root,instance===transformed,kind===direct,kind===indirect);
  }
};
const api=impl<"a","tcx",Builder>(cx);
api.codegen_coverage(builder,direct,scope);
fromCaller=true;
api.codegen_coverage(builder,indirect,scope);
console.log("來源 🦀",reads,queries,transforms);

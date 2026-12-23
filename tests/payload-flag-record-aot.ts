import {DeducedParamAttrs,UsageSummary} from "../output/rustc_middle/src/middle/deduced_param_attrs";
import type {Ty,TyCtxt,TypingEnv} from "../output/rustc_middle/src/middle/@deduced_param_attrs";
import {implRef} from "../output/rustc_middle/src/query/arena_cached";
import {mem} from "../src/compat";

// The arena consumer reads a field on the same context that the flag
// predicates pass to their Ty operations without inspecting it.
class Storage {
  count=0;
  alloc<T>(value:T){this.count++;return value;}
}
const dropless=new Storage(),owned=new Storage();
const tcx:TyCtxt<"probe">={arena:{dropless}},env={} as TypingEnv<"probe">;
const allocate=implRef<"probe",DeducedParamAttrs>(new mem<DeducedParamAttrs>(false));
class Sample {
  visits="";
  constructor(private drop:boolean,private freeze:boolean){}
  needs_drop(context:TyCtxt<"probe">,typing:TypingEnv<"probe">){
    if(context!==tcx||typing!==env)throw Error("changed drop inputs");
    this.visits+="D";
    return this.drop;
  }
  is_freeze(context:TyCtxt<"probe">,typing:TypingEnv<"probe">){
    if(context!==tcx||typing!==env)throw Error("changed freeze inputs");
    this.visits+="F";
    return this.freeze;
  }
}

console.log(UsageSummary.DROP,UsageSummary.SHARED_BORROW,UsageSummary.MUTATE,UsageSummary.CAPTURE);
for(let bits=0;bits<=255;bits++)for(let flags=0;flags<4;flags++){
  const usage=new UsageSummary(bits),value=new DeducedParamAttrs(usage);
  const record=allocate.alloc_in_arena(tcx,owned,value);
  if(record!==value)throw Error("arena changed the record");
  const sample=new Sample(!!(flags&1),!!(flags&2)),ty:Ty<"probe">=sample;
  const readonly=record.read_only(tcx,env,ty);
  const reads=sample.visits;
  sample.visits="";
  const none=record.captures_none(tcx,env,ty);
  console.log(bits,flags,record.is_default(),usage.contains(128),readonly,none,reads+"/"+sample.visits);
}
if(dropless.count!==1024||owned.count)throw Error("invalid arena selection");
for(const n of [-1,1.5,256,NaN,Infinity]){
  try{new UsageSummary(n);console.log("accepted invalid bits");}
  catch(e){console.log(String(e));}
}

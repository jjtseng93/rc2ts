import {incremental_verify_ich} from "../output/rustc_middle/src/verify_ich";
import type {DepGraphData,Diagnostic,Fingerprint,SerializedDepNodeIndex,StableHashState,TyCtxt} from "../output/rustc_middle/src/verify_ich.imports";
import {QueryVTable} from "../output/rustc_middle/src/query/system";
import type {QueryCache,QueryKey} from "../output/rustc_middle/src/query/system.imports";
import {Option} from "../src/compat";

interface Cache extends QueryCache {Key:QueryKey;Value:string}
const table=new QueryVTable<void,Cache>();
const index=7 as SerializedDepNodeIndex;
class State implements StableHashState<unknown>{
  stable_hash_controls(){return {hash_spans:true};}
}
class Context implements DepGraphData,TyCtxt<void>{
  readonly state=new State();
  readonly dep_graph=this;
  fingerprint:Fingerprint=[0n,0n];
  green=true;
  formatted=0;
  hashed=0;
  primary="";
  nested=0;
  rendered="";
  debugCalls=0;
  data(){return Option<DepGraphData>(this);}
  active(i:SerializedDepNodeIndex){if(i!==index)throw Error("index");}
  is_index_green(i:SerializedDepNodeIndex){this.active(i);return this.green;}
  prev_value_fingerprint_of(i:SerializedDepNodeIndex){this.active(i);return this.fingerprint;}
  prev_node_of(i:SerializedDepNodeIndex){this.active(i);return this;}
  debug(){this.debugCalls++;return "節點🧩";}
  with_stable_hashing_context<R>(f:(hcx:StableHashState<unknown>)=>R):R{return f(this.state);}
  crate_name(n:number){if(n!==0)throw Error("local crate");return "範例";}
  dcx(){return this;}
  emit_err(d:Diagnostic){
    if(d.kind==="Reentrant"){
      if(!d.message.includes("reentrant")||d.notes.length)throw Error("recursive diagnostic");
      this.nested++;
    }else{
      if(d.fields.dep_node!=="節點🧩"||!d.message.endsWith(d.fields.dep_node)||d.notes.length!==4||
        !d.notes[3].includes(d.fields.run_cmd))throw Error("diagnostic fields");
      this.primary=d.fields.run_cmd;
    }
  }
}
const cx=new Context();
table.format_value=value=>{
  cx.formatted++;
  incremental_verify_ich(cx,cx,value,index,table.hash_value_fn,table.format_value);
  cx.rendered=value;
  return value;
};
function verify(){
  incremental_verify_ich(cx,cx,"🍊",index,table.hash_value_fn,table.format_value);
}
table.hash_value_fn=null;
verify();
table.hash_value_fn=(state,value)=>{
  if(state!==cx.state||!state.stable_hash_controls().hash_spans||value!=="🍊")throw Error("hash inputs");
  cx.hashed++;
  return [0xffff_ffff_ffff_ffffn,1n];
};
cx.fingerprint=[0xffff_ffff_ffff_ffffn,1n];
verify();
cx.green=false;
let failures=0;
try{verify();}catch(e){
  if(String(e)!=="Error: fingerprint for green query instance not loaded from cache: 節點🧩")throw e;
  failures++;
}
if(cx.hashed!==1||cx.formatted!==0||cx.debugCalls!==1||failures!==1)throw Error("non-green");
cx.green=true;
cx.fingerprint=[0xffff_ffff_ffff_ffffn,0n];
try{verify();}catch(e){
  if(String(e)!=="Error: Found unstable fingerprints for 節點🧩: 🍊")throw e;
  failures++;
}
if(failures!==2||!cx.primary||cx.nested!==1||!cx.rendered)throw Error("mismatch");
verify();
console.log(cx.primary);
console.log(cx.hashed,cx.formatted,cx.debugCalls,cx.nested,cx.rendered);

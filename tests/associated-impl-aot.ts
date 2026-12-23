import {Err,Ok,mem,type Option,type Result} from "../src/compat";
import {implRef,implOption,implResult,type ArenaCached} from "../output/rustc_middle/src/query/arena_cached";
import type {ErrorGuaranteed} from "../output/rustc_span/src/lib.ErrorGuaranteed.input";

let events="";
class Typed {
  alloc<T>(value:T){events+="A";return value;}
}
class Dropless {
  alloc<T>(value:T){events+="B";return value;}
}
const pool=new Typed(),tcx={arena:{dropless:new Dropless()}};
const data={name:"共享🦀"};
type Item=typeof data;
type Outcome=Result<Item,ErrorGuaranteed>;
const err=Err({} as ErrorGuaranteed);
for(const drop of [true,false]){
  const layout=new mem<Item>(drop);
  const direct:ArenaCached<"tcx",Item,Item,Item>=implRef(layout);
  const opt:ArenaCached<"tcx",Option<Item>,Option<Item>,Item>=implOption(layout);
  const result:ArenaCached<"tcx",Outcome,Outcome,Item>=implResult(layout);
  if(direct.alloc_in_arena(tcx,pool,data)!==data)throw Error("reference changed");
  if(opt.alloc_in_arena(tcx,pool,null)!==null)throw Error("None changed");
  if(opt.alloc_in_arena(tcx,pool,data)!==data)throw Error("Some changed");
  if(result.alloc_in_arena(tcx,pool,err)!==err)throw Error("Err changed");
  const ok=result.alloc_in_arena(tcx,pool,Ok(data));
  if(!("value" in ok)||ok.value!==data)throw Error("Ok changed");
}
console.log(data.name,events);
const zeros=implOption(new mem<number>(false)),flags=implOption(new mem<boolean>(true));
console.log(zeros.alloc_in_arena(tcx,pool,0)===0,flags.alloc_in_arena(tcx,pool,false)===false,events);

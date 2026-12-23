import {is_rustc_intrinsic,type IntrinsicDef} from "../output/rustc_middle/src/ty/intrinsic";
import type {TyCtxt,DefId} from "../output/rustc_middle/src/ty/@intrinsic";

const key={} as DefId;
class Queries implements TyCtxt{
  last:IntrinsicDef|null=null;
  queries=0;
  intrinsic(actual:DefId){
    if(actual!==key)throw Error("changed query key");
    this.queries++;
    return this.last;
  }
}
const tcx=new Queries();
function check(expected:boolean,name:string){
  const before=tcx.queries;
  if(is_rustc_intrinsic(tcx,key,name)!==expected||tcx.queries!==before+1)
    throw Error("incorrect guard or repeated query");
}
check(false,"");
for(const name of ["","符號🦀","e\u0301","é","🧑🏽‍💻","x\0y"]){
  tcx.last={name:{Rustc:name},must_be_overridden:false,const_stable_indirect:true};
  check(true,name);
  check(false,name+"!");
  tcx.last={name:{Backend:{llvm:name}},must_be_overridden:true,const_stable_indirect:false};
  check(false,name);
}
console.log(tcx.queries);

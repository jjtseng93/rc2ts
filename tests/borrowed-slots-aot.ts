import {Steal} from "../output/rustc_data_structures/src/steal";
import type {StableHashCtxt,StableHasher} from "../output/rustc_data_structures/src/steal.imports";
const cx={} as StableHashCtxt,hasher={} as StableHasher;
class Datum{
  readonly type_name="crate::資料🦀";
  hashes=0;
  constructor(public label:string,private fail=false){}
  stable_hash<C extends StableHashCtxt>(ctx:C,h:StableHasher){
    if(ctx!==cx||h!==hasher)throw Error("bad hash context");
    this.hashes++;
    if(this.fail)throw Error("inner failure");
  }
}
const original=new Datum("first"),s=Steal.new(original);
if(s.is_stolen())throw Error("premature steal");
s.stable_hash(cx,hasher);
if(original.hashes!==1)throw Error("delegate");
{
  using a=s.borrow();
  using b=s.borrow();
  if(a.value!==b.value||b.value!==original)throw Error("identity");
  let rejected=false;
  try{s.steal();}catch{rejected=true;}
  if(!rejected)throw Error("still borrowed");
}
const replacement=new Datum("second",true);
{
  using guard=s.risky_hack_borrow_mut();
  guard.value.label="changed";
  if(original.label!=="changed")throw Error("mutable");
  guard.value=replacement;
  let rejected=false;
  try{s.steal();}catch{rejected=true;}
  if(!rejected)throw Error("exclusive");
}
let raised=false;
try{s.stable_hash(cx,hasher);}catch{raised=true;}
if(!raised||replacement.hashes!==1)throw Error("unwind");
if(s.steal()!==replacement||!s.is_stolen())throw Error("stolen");
let errors=0;
try{s.borrow();}catch{errors++;}
try{s.risky_hack_borrow_mut();}catch{errors++;}
try{s.steal();}catch{errors++;}
if(errors!==3)throw Error("missing panic");
console.log(replacement.type_name);

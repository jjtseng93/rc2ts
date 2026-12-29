import {Ty as TyIndex} from "../output/rustc_public/src/ty/tys.index_impl";
import {GlobalAlloc,AllocId} from "../output/rustc_public/src/mir/alloc";
import type {Handle} from "../output/rustc_public/src/compiler_interface.api";
import type {Binder,Ty,ExistentialTraitRef} from "../output/rustc_public/src/ty.inputs";
import {MachineInfo,Endian,MachineSize} from "../output/rustc_public/src/target";
import {TLV,CompilerInterface,BridgeTys} from "../output/rustc_public/src/compiler_interface.TLV";
import {RefCell,Cell,type CompilerCtxt,type Tables} from "../output/rustc_public/src/compiler_interface.api";

type Inputs=CompilerCtxt<unknown,BridgeTys>;
type Handles=Tables<unknown,BridgeTys>;
class Stable<T>{constructor(readonly value:T){} stable(){return this.value;}}
class Layout implements Inputs {
  readonly vtables=new Map<unknown,Map<unknown,number>>();
  readonly globals:GlobalAlloc[]=[];
  readonly tcx={};
  readonly tables:Handles={def_ids:new Map(),alloc_ids:this.globals};
  as(x:AllocId|Ty|Binder<ExistentialTraitRef>|null){
    const owner=this;
    return {internal(tables:Handles,tcx:object){
      if(tables!==owner.tables||tcx!==owner.tcx)throw Error("wrong handle space");
      if(x&&"marker" in x){
        if(x.type===TyIndex)return {data:BigInt(x._0)};
        if(x.type!==AllocId)throw Error("invalid id");
        return {data:x._0};
      }
      return {data:x};
    }};
  }
  global_alloc(x:Handle){
    const data=this.globals[Number(x.data)];
    if(!(data instanceof GlobalAlloc))throw Error("missing global");
    return new Stable(data);
  }
  vtable_allocation(ty:Handle,principal:Handle){
    const id=this.vtables.get(ty.data)?.get(principal.data);
    if(id!==undefined)return new Stable(AllocId.to_val(id));
    throw Error("missing vtable");
  }
  constructor(readonly order:Endian,readonly bits:bigint){}
  target_endian(){return this;}
  stable(tables:Handles,cx:Inputs){
    if(tables!==this.tables||cx!==this)throw Error("lost bridge identity");
    return this.order;
  }
  fail=false;
  target_pointer_size(){if(this.fail)throw Error("bridge");return this.bits;}
}
export function setup(layout:Layout){
  const c=new CompilerInterface<unknown>();
  c.cx=new RefCell<Inputs>(layout);
  c.tables=new RefCell(layout.tables);
  return new Cell(c);
}
export {Layout};
function query(){
  const actual=MachineInfo.target();
  if(actual.endian!==MachineInfo.target_endianness()||actual.pointer_width.bits()!==MachineInfo.target_pointer_width().bits())
    throw Error("inconsistent layout");
  if(JSON.stringify(actual.pointer_width)!=='{"num_bits":'+actual.pointer_width.bits()+"}")throw Error("serde");
  if(JSON.stringify(actual)!=='{"endian":"'+actual.endian+'","pointer_width":{"num_bits":'+actual.pointer_width.bits()+"}}")throw Error("wire");
  return actual.endian+" "+actual.pointer_width.bytes()+" "+actual.pointer_width.unsigned_int_max();
}
if(import.meta.main){
  for(const data of [new Layout(Endian.Big,64n),new Layout(Endian.Little,32n)]){
    const ptr=setup(data);
    data.fail=true;
    let caught=false;
    try{TLV.set(ptr,query);}catch{caught=true;}
    if(!caught||TLV.is_set())throw Error("unwind");
    data.fail=false;
    console.log(TLV.set(ptr,query),TLV.is_set());
  }
  if(JSON.stringify(MachineSize.from_bits((1n<<64n)-1n))!=='{"num_bits":18446744073709551615}')throw Error("u64");
  console.log(MachineSize.from_bits(128n).unsigned_int_max(),MachineSize.from_bits(256n).unsigned_int_max());
}

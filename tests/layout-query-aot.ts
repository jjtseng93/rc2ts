import {AnnotationSource, ConstQualifs, ConstraintCategory, CoroutineSavedLocal as Local, ReturnConstraint, implDebugForCoroutineLayout as debug} from "../output/rustc_middle/src/mir/query";
import type {CoroutineLayout, CoroutineSavedTy} from "../output/rustc_middle/src/mir/query";
import {type fmt, type IndexVec, index_format} from "../output/rustc_middle/src/mir/query.api";
import {BitMatrix} from "../output/rustc_index/src/bit_set.matrix";
import type {FieldIdx, VariantIdx} from "../output/rustc_abi/src/layout.types";

type Layout=CoroutineLayout<unknown>;
type Fields=IndexVec<FieldIdx,Local>;
type Field=(f:fmt.Formatter)=>fmt.Result;
const success:fmt.Result={ok:true,value:undefined},failure:fmt.Result={ok:false,error:Error("試🙂")};
const first=Local.from_u32(0),second=Local.from_usize(1);
const matrix=BitMatrix.new<Local,Local>(2,2);
matrix.insert(first,second);
const saved:CoroutineSavedTy<unknown>={ty:{} as CoroutineSavedTy<unknown>["ty"],source_info:{} as CoroutineSavedTy<unknown>["source_info"],ignore_for_traits:true,debuginfo_name:null};
class Pairs<I,T> implements IndexVec<I,T> {
  constructor(readonly rows: Array<readonly [I,T]>){}
  iter_enumerated(){return this.rows}
}
const fields:Fields=new Pairs([[0 as FieldIdx,second]]);
const variants:Array<readonly [VariantIdx,Fields]>=[];
for(let i=0;i<6;i++)variants.push([i as VariantIdx,fields]);
const input:Layout={
  field_tys:new Pairs([[first,saved]]),
  variant_fields:new Pairs(variants),
  variant_source_info:new Pairs([]),
  storage_conflicts:matrix,pack:{} as Layout["pack"],
};

class Sink implements fmt.Formatter {
  status:fmt.Result=success;
  events:string[]=[];
  constructor(readonly pretty:boolean,readonly broken=false){}
  alternate(){return this.pretty}
  debug_struct(name:string){this.events.push(name);return this}
  debug_map(){return this}
  field_with(name:string,field:Field){this.events.push(name);if(this.status.ok)this.status=field(this);return this}
  field(name:string,value:Layout["storage_conflicts"]){
    if(value!==matrix)throw Error("matrix");
    this.events.push(name);return this
  }
  entries(items:Iterable<readonly [Local,CoroutineSavedTy<unknown>]>){
    for(const [key,value] of items){
      if(value!==saved)throw Error("saved type");
      this.events.push(index_format.replace("{}",String(key)));
    }
    return this
  }
  key_with(key:Field){if(this.status.ok)this.status=key(this);return this}
  value_with(value:Field){if(this.status.ok)this.status=value(this);return this}
  finish(){return this.status}
  write_fmt(pattern:string,value:string|Fields,index?:VariantIdx){
    if(this.broken)return failure;
    if(typeof value==="string"){
      if(pattern!==(this.pretty?"{variant_name:9}({idx:?})":"{variant_name}"))throw Error("key");
      this.events.push(value+(index===undefined?"":"("+String(index)+")"));
    }else{
      if(pattern!=="{fields:?}"||value!==fields)throw Error("value");
      this.events.push("fields");
    }
    return success
  }
}
for(const pretty of [false,true]){
  const sink=new Sink(pretty);
  console.log(debug.fmt(input,sink).ok,sink.events.join(" "));
}
console.log(debug.fmt(input,new Sink(false,true))===failure);
const q=new ConstQualifs();
console.log(q.has_mut_interior,q.needs_drop,q.needs_non_const_drop,q.tainted_by_errors===null);
const cast=ConstraintCategory.Cast({is_raw_ptr_dyn_type_cast:true,is_implicit_coercion:false,unsize_to:null});
const ret=ConstraintCategory.Return(ReturnConstraint.ClosureUpvar(7 as FieldIdx));
const annotation=ConstraintCategory.TypeAnnotation(AnnotationSource.OpaqueCast);
if(cast.tag==="Cast"&&ret.tag==="Return"&&ret.data[0].tag==="ClosureUpvar"&&annotation.tag==="TypeAnnotation")
  console.log(cast.data.is_raw_ptr_dyn_type_cast,ret.data[0].data[0],annotation.data[0],ConstraintCategory.Yield().tag);

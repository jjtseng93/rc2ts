import type {Region as PackedRegion,Const as PackedConst} from "types/rustc_type_ir";
import {ReverseMapper} from "../output/rustc_middle/src/ty/opaque_types";
import {ArgSlots,KindSlots,Tag,GenericArgKind as Arg,type Region,type Ty,type Const,type GenericArg,type Clauses,
  type TyCtxt as I,type GenericArgs,type Diagnostic} from "../output/rustc_middle/src/ty/sty.nominal";
import {RegionTag as R,type Creation} from "../output/rustc_type_ir/src/sty/mod.err";
import {ConstTag as C,type ConstKind} from "../output/rustc_type_ir/src/sty/consts.inputs";
import type {TypeFolder,FallibleTypeFolder} from "../output/rustc_type_ir/src/fold.folder";
import {Ok,type Result} from "../src/compat";

type F=TypeFolder<I>;
type Payload=ReturnType<GenericArg["kind"]>;
type Kind=ReturnType<Ty["kind"]>;
const token={label:"🦀"};
const failure="失敗";
let visited=0,errors=0,assertions=0;
// A single storage layout carries all payload slots, including when the
// compiler can see values of every variant in the same map.
class Slots<const K extends Arg,V0,V1,V2> extends ArgSlots<K,V0,V1,V2>{
  debug(){return "wrong kind"}
}
class Argument {
  constructor(readonly item:Payload){}
  kind(){return this.item}
  fold_with(f:F):GenericArg{
    const k=this.kind();
    switch(k.tag){
      case Arg.Lifetime:return f.fold_region(k.v0).into();
      case Arg.Const:return f.fold_const(k.v2).into();
      case Arg.Type:return f.fold_ty(k.v1).into();
    }
  }
}
interface Lifetime extends PackedRegion<I>{}
class Lifetime {
  private readonly arg=new Argument(new Slots(Arg.Lifetime,this,null,null));
  constructor(readonly tag:R){}
  into(){return this.arg}
  kind(){return this}
  to_string(){return "'蟹"}
  debug(){return "'變數"}
}
class Flags {
  clone(){return this}
  has_infer(){return false}
  has_non_region_infer(){return false}
  has_type_flags(){return false}
}
interface NumberConst extends PackedConst<I>{}
class NumberConst extends Flags {
  private readonly arg=new Argument(new Slots(Arg.Const,null,null,this));
  constructor(readonly tag:C){super()}
  into(){return this.arg}
  kind(){return this}
  to_string(){return "N🦀"}
  fold_with(f:F){return f.fold_const(this)}
  try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Const,E>{return f.try_fold_const(this)}
  super_fold_with(){return this}
  try_super_fold_with(){return Ok(this)}
}
class Value extends Flags {
  private readonly arg=new Argument(new Slots(Arg.Type,null,this,null));
  constructor(readonly data:Kind){super()}
  into():GenericArg{return this.arg}
  kind(){return this.data}
  to_string(){return "型別"}
  fold_with(f:F):Ty{return f.fold_ty(this)}
  try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Ty,E>{return f.try_fold_ty(this)}
  super_fold_with(){visited++;return this}
  try_super_fold_with(){return Ok(this)}
}
class Args {
  constructor(readonly values:readonly GenericArg[]){}
  iter(){return this.values}
}
const early=new Lifetime(R.ReEarlyParam),late=new Lifetime(R.ReLateParam),fixed=new Lifetime(R.ReStatic);
const t=new Value(new KindSlots(Tag.Param,0n,null,token)),v=new Value(new KindSlots(Tag.Bool,0n,null,token));
const n=new NumberConst(C.Param),c=new NumberConst(C.Value);
class Context {
  declare Ty:Ty;
  declare Region:Region;
  declare Const:Const;
  declare Clauses:Clauses;
  declare GenericArg:GenericArg;
  declare GenericArgs:GenericArgs;
  declare ErrorGuaranteed:object;
  declare LocalOpaqueTyId:{into():unknown};
  readonly lifetimes={re_static:fixed};
  get interners(){return this}
  debug_assert_args_compatible(id:bigint,args:GenericArgs){
    if((id!==29n&&id!==28n)||args.iter().length!==3)throw Error(failure);
    assertions++;
  }
  typeck_root_def_id(id:bigint){return id-1n}
  generics_of(){return {parent_count:1}}
  variances_of():never{throw Error(failure)}
  mk_args_from_iter(args:readonly GenericArg[]|{next():GenericArg|null}){
    if(Array.isArray(args))return new Args(args);
    throw Error(failure)
  }
  intern_region(a:Creation<this>){
    if(a.guar!==token)throw Error(failure);
    return new Lifetime(a.tag)
  }
  mk_ct_from_kind(a:ConstKind<this>){
    if(a.e!==token)throw Error(failure);
    return new NumberConst(a.tag)
  }
  intern_error(e:object){
    if(e!==token)throw Error(failure);
    return new Value(new KindSlots(Tag.Error,0n,null,token))
  }
  intern_closure(def_id:bigint,args:GenericArgs){return new Value(new KindSlots(Tag.Closure,def_id,args,token))}
  intern_coroutine(def_id:bigint,args:GenericArgs){return new Value(new KindSlots(Tag.Coroutine,def_id,args,token))}
  intern_coroutine_witness(def_id:bigint,args:GenericArgs){return new Value(new KindSlots(Tag.CoroutineWitness,def_id,args,token))}
  dcx(){return this}
  struct_span_err(span:bigint,msg:string){console.log(span.toString(),msg);return this}
  with_span_label(span:bigint,msg:string){console.log(span.toString(),msg);return this}
  emit_err(err?:Diagnostic){
    errors++;
    if(err)console.log(err.fields.span.toString(),err.primary,err.fields.ct,err.message);
    return token
  }
}
const tcx:I=new Context(),map=new Map<GenericArg,GenericArg>();
const f=ReverseMapper.new(tcx,map,17n);
try{f.fold_region(new Lifetime(R.ReVar))}catch(e){console.log(String(e))}
console.log(f.cx()===tcx,f.fold_region(fixed)===fixed,f.fold_region(early).kind().tag===R.ReError);
console.log(f.fold_ty(t).kind().tag===Tag.Error,f.fold_const(n).kind().tag===C.Error);
map.set(t.into(),v.into());
map.set(n.into(),c.into());
map.set(early.into(),late.into());
console.log(f.fold_region(early)===late,f.fold_ty(t)===v,f.fold_const(n)===c,f.fold_const(c)===c,f.fold_ty(v)===v);
const args=new Args([late.into(),t.into(),n.into()]);
for(const tag of [Tag.Closure,Tag.Coroutine,Tag.CoroutineWitness] as const){
  const result=f.fold_ty(new Value(new KindSlots(tag,29n,args,token))).kind();
  if(result.tag!==Tag.Closure&&result.tag!==Tag.Coroutine&&result.tag!==Tag.CoroutineWitness)throw Error(failure);
  const values=result.args.iter();
  console.log(result.tag===tag,values[0]===fixed.into(),values[1]===v.into(),values[2]===c.into());
}
map.set(t.into(),c.into());
map.set(n.into(),late.into());
map.set(late.into(),v.into());
try{f.fold_ty(t)}catch(e){console.log(String(e))}
try{f.fold_const(n)}catch(e){console.log(String(e))}
try{f.fold_region(late)}catch(e){console.log(String(e))}
console.log(errors,visited,assertions);

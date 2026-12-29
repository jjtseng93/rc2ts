import {TypeFreshener} from "../output/rustc_infer/src/infer/freshen";
import {Borrow,ty,Tag,TagInfer as T,RegionKind as R,Integer,Float,type Ty,type TyCtxt,type Clauses} from "../output/rustc_middle/src/ty/sty.infer";
import type {ConstKind} from "../output/rustc_type_ir/src/sty/consts.infer";
import type {TypeFolder,FallibleTypeFolder} from "../output/rustc_type_ir/src/fold.folder";
import {Ok,type Result} from "../src/compat";

type Folder=TypeFolder<TyCtxt>;
let checks=0,visits=0,created=0,entered=0,left=0,active=false;
class Flags{
  clone(){return this}
  has_infer(){return true}
  has_non_region_infer(){return true}
  has_type_flags(){return true}
  debug(){return "型別🦀"}
}
class Value extends Flags{
  constructor(readonly data:ReturnType<Ty["kind"]>,readonly fast=false){super()}
  kind(){return this.data}
  has_infer(){return !this.fast}
  has_erasable_regions(){return false}
  fold_with(f:Folder){return f.fold_ty(this)}
  try_fold_with<E>(f:FallibleTypeFolder<TyCtxt,E>):Result<Ty,E>{return f.try_fold_ty(this)}
  super_fold_with(){visits++;return this}
  try_super_fold_with(){return Ok(this)}
}
class Constant extends Flags{
  constructor(readonly data:ReturnType<ty.Const["kind"]>){super()}
  kind(){return this.data}
  fold_with(f:Folder){return f.fold_const(this)}
  try_fold_with<E>(f:FallibleTypeFolder<TyCtxt,E>):Result<ty.Const,E>{return f.try_fold_const(this)}
  super_fold_with(){visits++;return this}
  try_super_fold_with(){return Ok(this)}
}
class Region{
  constructor(readonly tag:R){}
  kind(){return this}
}
function infer(tag:T,vid:number){return new Value({tag:Tag.Infer as const,value:{tag,vid,debug(){return "新變數"}}})}
function number(vid:number){return new Constant({tag:ty.ConstKind.Infer,value:ty.InferConst.Var(vid)})}
const early=new Region(R.ReEarlyParam),fixed=new Region(R.ReBound),erased=new Region(R.ReErased);
const a=new Value({tag:Tag.Bool},true),b=new Value({tag:Tag.Char}),c=new Value({tag:Tag.Str}),d=new Value({tag:Tag.Never});
const cached=infer(T.FreshTy,0);
const root=infer(T.TyVar,2),amount=number(2);
class Context{
  declare Ty:Ty;
  declare Const:ty.Const;
  declare Region:ty.Region;
  declare Clauses:Clauses;
  lifetimes={re_erased:erased};
  get interners(){return this}
  types={
    infer_fresh_tys:[cached],infer_fresh_int_tys:[],infer_fresh_float_tys:[],
    isize:a,i8:a,i16:a,i32:b,i64:a,i128:a,usize:a,u8:c,u16:a,u32:a,u64:a,u128:a,
    f16:a,f32:a,f64:d,f128:a,
  };
  intern_infer(v:ty.InferTy){created++;return infer(v.tag,v.vid)}
  mk_ct_from_kind(k:ConstKind<this>){created++;return new Constant(k)}
}
class TypeTable{
  root_var(v:number){return v%2}
  probe(v:number){return {known(){return v===1?root:null}}}
}
class ConstTable{
  find(v:number){return {vid:v%2}}
  probe_value(v:number){return {known(){return v===1?amount:null}}}
}
class IntTable{
  find(v:number){return v%2}
  probe_value(v:number){
    if(v===1)return {tag:Integer.IntType as const,ty:ty.IntTy.I32}
    if(v===3)return {tag:Integer.UintType as const,ty:ty.UintTy.U8}
    return {tag:Integer.Unknown as const,ty:null}
  }
}
class FloatTable{
  find(v:number){return v%2}
  probe_value(v:number){
    if(v===1)return {tag:Float.Known as const,ty:ty.FloatTy.F64}
    return {tag:Float.Unknown as const,ty:null}
  }
}
class Guard extends Borrow{
  constructor(){
    super();
    if(active)throw Error("overlapping mutable borrow");
    active=true;entered++;
  }
  type_variables(){return new TypeTable()}
  const_unification_table(){return new ConstTable()}
  int_unification_table(){return new IntTable()}
  float_unification_table(){return new FloatTable()}
  protected release(){active=false;left++}
}
class Cell{borrow_mut(){return new Guard()}}
const infcx={tcx:new Context(),inner:new Cell()};
const f=TypeFreshener.new(infcx);
function check(ok:boolean){if(!ok)throw Error("freshening failed");checks++}
check(f.cx()===infcx.tcx);
check(f.fold_region(early)===erased);
check(f.fold_region(fixed)===fixed);
check(f.fold_ty(a)===a);
check(f.fold_ty(b)===b);
check(f.fold_ty(infer(T.TyVar,1))===cached);
check(f.fold_ty(infer(T.TyVar,4))===cached);
check(f.fold_ty(infer(T.IntVar,1))===b);
check(f.fold_ty(infer(T.IntVar,3))===c);
check(f.fold_ty(infer(T.FloatVar,1))===d);
const int=f.fold_ty(infer(T.IntVar,2)),float=f.fold_ty(infer(T.FloatVar,2));
check(f.fold_ty(infer(T.IntVar,4))===int);
check(f.fold_ty(infer(T.FloatVar,4))===float);
if(!(int instanceof Value&&float instanceof Value))throw Error("invalid type");
const i=int.kind(),v=float.kind();
check(i.tag===Tag.Infer&&i.value.tag===T.FreshIntTy&&i.value.vid===1);
check(v.tag===Tag.Infer&&v.value.tag===T.FreshFloatTy&&v.value.vid===2);
const n=f.fold_const(number(1));
if(!(n instanceof Constant))throw Error("invalid const");
check(f.fold_const(number(4))===n);
const param=new Constant({tag:ty.ConstKind.Param});
check(f.fold_const(param)===param);
try{n.fold_with(f)}catch(e){console.log(String(e))}
try{int.fold_with(f)}catch(e){console.log(String(e))}
try{f.fold_ty(new Value({tag:Tag.Bound}))}catch(e){console.log(String(e))}
check(entered===left&&!active);
console.log(checks,visits,created,entered,f.ty_freshen_count,f.const_freshen_count);
const limit=TypeFreshener.new(infcx);
limit.ty_freshen_count=0xffff_ffff;
let overflow=false;
try{limit.fold_ty(root)}catch{overflow=true}
console.log(overflow,limit.ty_freshen_count,active,entered===left);

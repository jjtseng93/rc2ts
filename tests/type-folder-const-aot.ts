import {erase_and_anonymize_regions} from "../output/rustc_middle/src/ty/erase_regions";
import {RegionKind,type Binder as Bound,type Region,type Ty as EraseTy,type Const as EraseConst,type Clauses as EraseClauses} from "../output/rustc_middle/src/ty/erase_regions.inputs";
import {expand_abstract_consts as expand,NotConstEvaluatable,CastKind,
  type BoundAbstractConst} from "../output/rustc_middle/src/ty/abstract_const";
import {AliasConstKind,ConstKind,TypeFlags,type Ty,type Const,type Clauses,type TyCtxt,type Args} from "../output/rustc_middle/src/ty/abstract_const.ty";
import type {ConstKind as Creation} from "../output/rustc_type_ir/src/sty/consts.inputs";
import type {TypeFolder,FallibleTypeFolder} from "../output/rustc_type_ir/src/fold.folder";
import {Ok,Err,type Result} from "../src/compat";

type I=TyCtxt<void>;
type F=TypeFolder<I>;
const token={message:"型別🦀"};
const resolved={id:1},missing={id:2},failed={id:3};
const flags=TypeFlags.HAS_CONST_ALIAS;
let visits=0,errors=0,erase=0,inst=0;
class Lifetime {
  constructor(readonly tag:RegionKind){}
  kind(){return this;}
}
const source=new Lifetime(RegionKind.ReStatic),erased=new Lifetime(RegionKind.ReErased);
class EraseContext {
  declare Ty:EraseTy<void>;
  declare Const:EraseConst<void>;
  declare Region:Region<void>;
  declare Clauses:EraseClauses<void>;
  readonly lifetimes={re_erased:erased};
  anonymize_bound_vars<T>(b:Bound<void,T>){return b;}
  erase_and_anonymize_regions_ty(_t:EraseTy<void>):never{throw Error("unexpected type query");}
}
const eraseCx=new EraseContext();
class Arguments {
  constructor(readonly region:Lifetime){}
  clone(){return this;}
  has_non_region_infer(){return false;}
  has_infer(){return false;}
  has_type_flags(mask:number){return (mask&TypeFlags.HAS_FREE_REGIONS)!==0;}
  fold_with(f:{fold_region(input:Region<void>):unknown}){
    if(f.fold_region(this.region)!==erased)throw Error("not erased");
    erase++;
    return new Arguments(erased);
  }
  try_fold_with(){return Ok(this);}
}
const args=new Arguments(source);
class Value {
  constructor(readonly tag:AliasConstKind,readonly id:object,readonly isAlias:boolean){}
  clone(){return this;}
  has_infer(){return false;}
  has_non_region_infer(){return false;}
  has_type_flags(mask:number){return this.isAlias&&(mask&flags)!==0;}
  fold_with(f:F):Const<void>{return f.fold_const(this);}
  try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Const<void>,E>{return f.try_fold_const(this);}
  super_fold_with(_f:F){visits++;return this;}
  try_super_fold_with<E>(_f:FallibleTypeFolder<I,E>){return Ok(this);}
  kind(){
    if(!this.isAlias)return {tag:ConstKind.Value as const};
    return {tag:ConstKind.Alias as const,alias_const:{kind:{tag:this.tag,def_id:this.id},args}};
  }
}
const target=new Value(AliasConstKind.Free,resolved,false),bad=new Value(AliasConstKind.Free,failed,false);
class Binder {
  instantiate(_tcx:I,args:Args<void>){
    if(!(args instanceof Arguments)||args.region!==erased)throw Error("unresolved lifetime");
    inst++;return this;
  }
  skip_norm_wip(){return target;}
}
const binder=new Binder();
class Context {
  declare Ty:Ty<void>;
  declare Const:Const<void>;
  declare Region:unknown;
  declare Clauses:Clauses<void>;
  declare ErrorGuaranteed:object;
  mk_ct_from_kind(k:Creation<this>){
    if(k.tag!==ConstKind.Error||k.e!==token)throw Error("diagnostic");
    errors++;
    return bad;
  }
  thir_abstract_const(id:object):BoundAbstractConst<void>{
    if(id===missing)return Ok(null);
    if(id===failed)return Err(token);
    if(id!==resolved)throw Error("id");
    return Ok(binder);
  }
  erase_and_anonymize_regions(value:Args<void>){
    if(!(value instanceof Arguments))throw Error("expected generic arguments");
    return erase_and_anonymize_regions<void,Arguments>(eraseCx,value);
  }
}
const cx=new Context();
console.log(NotConstEvaluatable.from(token)===token,CastKind.As,CastKind.Use);
for(const tag of [AliasConstKind.Projection,AliasConstKind.InherentSelf,AliasConstKind.InherentImpl,AliasConstKind.Free,AliasConstKind.Anon]){
  const input=new Value(tag,resolved,true);
  if(expand<void,Const<void>>(cx,input)!==target)throw Error("unexpanded");
}
console.log(visits,inst,erase,errors);
const p=new Value(AliasConstKind.Free,missing,true);
console.log(expand<void,Const<void>>(cx,p)===p,visits);
console.log(expand<void,Const<void>>(cx,new Value(AliasConstKind.Anon,failed,true))===bad,visits,errors);

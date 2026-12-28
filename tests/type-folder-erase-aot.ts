import type {FallibleTypeFolder} from "../output/rustc_type_ir/src/fold.folder";
import {provide,erase_and_anonymize_regions as erase} from "../output/rustc_middle/src/ty/erase_regions";
import {RegionKind, TypeFlags, type TypeFolder, type Providers, type Ty, type Const,
  type TyCtxt, type Clauses, type Binder, type Region} from "../output/rustc_middle/src/ty/erase_regions.inputs";
import {captureDebug} from "../src/linked";
import {Ok} from "../src/compat";

type I=TyCtxt<void>;
type Folder=TypeFolder<I>;
class Lifetime {
  constructor(readonly tag:RegionKind){}
  kind(){return this;}
}
const bound=new Lifetime(RegionKind.ReBound),free=new Lifetime(RegionKind.ReStatic);
const erased=new Lifetime(RegionKind.ReErased);
class QueryTable { declare erase_and_anonymize_regions_ty:Providers["erase_and_anonymize_regions_ty"]; }
const providers=new QueryTable();
provide(providers);
class Ctxt {
  declare readonly Ty:Ty<void>;
  declare readonly Const:Const<void>;
  declare readonly Region:Region<void>;
  declare readonly Clauses:Clauses<void>;
  readonly lifetimes={re_erased:erased};
  calls=0;
  binders=0;
  anonymize_bound_vars<T>(t:Binder<void,T>){this.binders++;return t;}
  erase_and_anonymize_regions_ty(t:Ty<void>){
    this.calls++;
    return providers.erase_and_anonymize_regions_ty<void>(this,t);
  }
}
const tcx=new Ctxt();
let visits=0;
class Operand {
  constructor(readonly flags:number,readonly entry:number){}
  has_type_flags(mask:number){return (this.flags&mask)!==0;}
  has_infer(){return this.has_type_flags(TypeFlags.HAS_INFER);}
  has_non_region_infer(){return this.has_type_flags(TypeFlags.HAS_TY_INFER);}
  clone(){return this;}
  fold_with(f:Folder):this{
    if(this.entry===0)f.fold_ty(this);
    if(this.entry===1)f.fold_const(this);
    if(this.entry===2)f.fold_clauses(this);
    if(this.entry===3)f.fold_predicate(this);
    if(this.entry===4)f.fold_binder<Ty<void>>(this);
    return this;
  }
  super_fold_with(f:Folder):this{
    if(f.cx()!==tcx||f.fold_region(bound)!==bound||f.fold_region(free)!==erased)throw Error("wrong region");
    visits++;
    return this;
  }
  try_fold_with<F extends FallibleTypeFolder<I>>(_f:F){return Ok(this);}
  try_super_fold_with<F extends FallibleTypeFolder<I>>(_f:F){return Ok(this);}
}
const events:{pattern:string;args:unknown[]}[]=[];
captureDebug(events);
const plain=new Operand(TypeFlags.HAS_TY_PARAM,0);
console.log(erase<void,Operand>(tcx,plain)===plain,tcx.calls,visits,events.length);
const a=new Operand(TypeFlags.HAS_FREE_REGIONS,0);
console.log(erase<void,Operand>(tcx,a)===a,tcx.calls,visits,events.length);
console.log(events[0].args[0]===a,events[1].args[0]===a);
const b=new Operand(TypeFlags.HAS_FREE_REGIONS|TypeFlags.HAS_TY_INFER,0);
console.log(erase<void,Operand>(tcx,b)===b,tcx.calls,visits,events.length);
for(let entry=1;entry<=4;entry++)erase<void,Operand>(tcx,new Operand(TypeFlags.HAS_BINDER_VARS,entry));
captureDebug();
console.log(tcx.calls,tcx.binders,visits,events.length);
console.log(TypeFlags.HAS_PARAM,TypeFlags.HAS_INFER,(TypeFlags.HAS_FREE_LOCAL_NAMES&TypeFlags.HAS_TY_FRESH)!==0);

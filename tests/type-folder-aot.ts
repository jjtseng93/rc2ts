import {DeepResolverIgnoringRegions,deeply_resolve_via_region_graph as resolve} from "../output/rustc_infer/src/infer/resolve";
import {TyKind,ConstTag,InferTy,InferConst,RegionKind,Ok,
  type Result,type TypeFolder,type FallibleTypeFolder,type TyCtxt,type Ty,type Const,type Region,type Clauses} from "../output/rustc_infer/src/infer/resolve.inputs";

type I=TyCtxt<void>;
type Folder=TypeFolder<I>;
type Try=FallibleTypeFolder<I>;
class Context {
  declare readonly Ty:Ty<void>;
  declare readonly Const:Const<void>;
  declare readonly Region:Region<void>;
  declare readonly Clauses:Clauses<void>;
}
class Life {
  constructor(readonly tag:RegionKind){}
  kind(){return this;}
  clone(){return this;}
  has_type_flags(_flags:number){return this.has_infer();}
  has_non_region_infer(){return false;}
  has_infer(){return this.tag===RegionKind.ReVar;}
  fold_with(f:Folder):Region<void>{return f.fold_region(this);}
  try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Region<void>,E>{return f.try_fold_region(this);}
}
let visits=0;
class Base {
  constructor(readonly active=true){}
  clone(){return this;}
  has_type_flags(_flags:number){return this.has_infer();}
  has_non_region_infer(){return this.active;}
  has_infer(){return this.active;}
  debug(){return "變數🦀";}
  super_fold_with(_f:Folder){visits++;return this;}
  try_super_fold_with<F extends Try>(_f:F){visits++;return Ok(this);}
}
class Payload<V extends InferTy|InferConst> { constructor(readonly tag:V,readonly vid:number){} }
class Variable extends Base {
  constructor(readonly tag:InferTy|null,active=true){super(active);}
  kind(){
    if(this.tag===null)return {tag:TyKind.Bool as const};
    return {tag:TyKind.Infer as const,value:new Payload(this.tag,7)};
  }
  fold_with(f:Folder):Ty<void>{return f.fold_ty(this);}
  try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Ty<void>,E>{return f.try_fold_ty(this);}
}
class Constant extends Base {
  constructor(readonly tag:InferConst|null,active=true){super(active);}
  kind(){
    if(this.tag===null)return {tag:ConstTag.Param as const};
    return {tag:ConstTag.Infer as const,value:new Payload(this.tag,8)};
  }
  fold_with(f:Folder):Const<void>{return f.fold_const(this);}
  try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Const<void>,E>{return f.try_fold_const(this);}
}
class Pred extends Base {
  fold_with(f:Folder):Clauses<void>{return f.fold_clauses(this);}
  try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Clauses<void>,E>{return f.try_fold_clauses(this);}
}
class Environment {
  readonly tcx=new Context();
  readonly lexical_region_resolutions=this;
  readonly resolved=new Life(RegionKind.ReStatic);
  calls=0;
  ready=true;
  borrow(){return this;}
  as_ref(){return this;}
  expect(m:string){if(!this.ready)throw Error(m);return this;}
  resolve_region(tcx:I,r:Region<void>){
    if(tcx!==this.tcx||r.kind().tag!==RegionKind.ReVar)throw Error("region");
    return this.resolved;
  }
  shallow_resolve(v:Ty<void>){this.calls++;return v;}
  shallow_resolve_const(v:Const<void>){this.calls++;return v;}
}
const env=new Environment(),deep=DeepResolverIgnoringRegions.new<void,void>(env);
const t=new Variable(null),c=new Constant(null),pred=new Pred(),region=new Life(RegionKind.ReVar);
console.log(deep.cx()===env.tcx,deep.fold_region(region)===region);
deep.fold_ty(new Variable(null,false));
deep.fold_const(new Constant(null,false));
console.log(env.calls);
deep.fold_ty(t);
deep.fold_const(c);
deep.fold_clauses(pred);
deep.fold_predicate(pred);
console.log(visits,env.calls);
console.log(resolve<void,Ty<void>>(env,t).ok,resolve<void,Const<void>>(env,c).ok,resolve<void,Clauses<void>>(env,pred).ok);
console.log(visits,env.calls);
for(const tag of [InferTy.TyVar,InferTy.IntVar,InferTy.FloatVar]){
  const r=resolve<void,Ty<void>>(env,new Variable(tag));
  if(!r.ok)console.log(r.error.unresolved.tag,r.error.unresolved.vid);
}
const k=resolve<void,Const<void>>(env,new Constant(InferConst.Var));
if(!k.ok)console.log(k.error.unresolved.tag,k.error.unresolved.vid);
const result=resolve<void,Region<void>>(env,region);
if(result.ok)console.log(result.value===env.resolved);
env.ready=false;
console.log(resolve<void,Region<void>>(env,new Life(RegionKind.ReStatic)).ok);
try{resolve<void,Region<void>>(env,region);}catch(e){console.log(String(e));}
try{resolve<void,Ty<void>>(env,new Variable(InferTy.FreshIntTy));}catch(e){console.log(String(e));}
try{resolve<void,Const<void>>(env,new Constant(InferConst.Fresh));}catch(e){console.log(String(e));}

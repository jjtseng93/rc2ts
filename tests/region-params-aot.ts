import {NiceRegionError} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/util";
import {type Span,type Ident,ty,type DefId,type DefIndex,type CrateNum,type LocalDefId,
  type Region,Kind,type Binder,type FnSig,type Ty,type Folder,type TyCtxt,type TypeFoldable,
  BoundRegionKind,type HirId,RegionKind,BoundVarIndexKind} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/util.api";
import {DebruijnIndex} from "../output/rustc_type_ir/src/lib.binder";
import {newtype_index} from "../src/collections";
const index=newtype_index<DefIndex>(0xffff_ff00),krate=newtype_index<CrateNum>(0xffff_ff00).ZERO;
export const span={} as Span;
const id={} as HirId;
class Pat {
  ident:Ident|null=null;
  simple_ident(){return this.ident}
}
class Param {
  readonly hir_id=id;
  constructor(readonly pat:Pat){}
}
export class Key implements DefId,LocalDefId{
  krate=krate;
  local_def_index:DefIndex;
  index:DefIndex;
  constructor(n=1){this.index=this.local_def_index=index.new(n)}
  local=true;
  to_def_id(){return this;}
  as_local(){return this.local?this:null;}
}
export const key=new Key();
export class R {
  constructor(public value:Kind,readonly text=""){}
  is_static(){return this.value.tag===RegionKind.ReStatic}
  is_named(){return !!this.text}
  to_string(){return this.text}
  kind(){return this.value;}
}
export const first=new R(Kind.Late({scope:key,kind:ty.LateParamRegionKind.Anon(0)}));
export const early=new R(Kind.Early({index:0,name:"'甲🦀"}));
export const other=new R(Kind.Other(RegionKind.ReStatic));
export function bound(index:BoundVarIndexKind,depth:number){
  return new R(Kind.Bound(index,DebruijnIndex.from_u32(depth)));
}
export class Term implements Ty {
  constructor(public regions:Region[],public nested=false){}
  tag:ReturnType<Ty["kind"]>={tag:"FnDef"};
  kind(){return this.tag}
  fn_sig(){return {output:()=>new Bound(this)}}
  has_regions(){return this.regions.length>0;}
  fold_with(folder:Folder):Ty{
    if(this.nested)return folder.fold_binder<Ty>(new Nested(this)).skip_binder();
    return folder.fold_ty(this);
  }
  super_fold_with(folder:Folder):Term{
    const data:Region[]=[];
    for(const region of this.regions){
      if(!(region instanceof R))throw Error("non-interned region");
      data.push(folder.fold_region(region));
    }
    return new Term(data,this.nested);
  }
}
class Nested{
  constructor(private value:Term){}
  skip_binder(){return this.value}
  super_fold_with(folder:Folder){return new Nested(this.value.super_fold_with(folder))}
}
class Bound<T> implements Binder<T>{
  constructor(private value:T){}
  skip_binder(){return this.value}
  map_bound(f:(t:T)=>Ty|null){
    const output=f(this.value);
    return {transpose:():Binder<Ty>|null=>output===null?null:new Bound(output)};
  }
}
class Signature implements FnSig{
  constructor(public variadic:boolean,public terms:Term[]){}
  c_variadic(){return this.variadic}
  inputs(){return this.terms}
}
class Early<T>{
  constructor(private t:T){}
  instantiate_identity(){return this}
  skip_norm_wip(){return this.t}
}
export class Ctx implements TyCtxt{
  declare Region:Region;
  declare Ty:Ty;
  declare Clauses:TyCtxt["Clauses"];
  declare Const:TyCtxt["Const"];
  generic_param_scope=key;
  header={is_async:()=>this.async};
  decl={output:{span:()=>span}};
  closure=false;
  async=true;
  sig=new Signature(true,[new Term([other]),new Term([first,early,other,bound(BoundVarIndexKind.Bound,0),bound(BoundVarIndexKind.Canonical,0)],true)]);
  readonly pat=new Pat();
  params=[new Param(new Pat()),new Param(this.pat),new Param(new Pat())];
  with_terms(terms:Term[],ident:Ident|null){
    this.sig.terms=terms;
    this.pat.ident=ident;
  }
  result=new Term([first]);
  future:Term|null=new Term([early]);
  visited=false;
  tcx(){return this;}
  generics_of(){return {region_param:()=>({def_id:key})}}
  parent(){return key}
  hir_node_by_def_id(){return {tag:"Expr",kind:this.closure?"Closure":"Block"}}
  hir_maybe_body_owned_by(){return {id:()=>({hir_id:id}),params:this.params}}
  hir_body_owner(){return id}
  hir_fn_decl_by_hir_id(){return {inputs:this.params}}
  fn_sig(){return new Early(new Bound<FnSig>(this.sig))}
  liberate_late_bound_regions(_id:DefId,sig:Binder<FnSig>){return sig.skip_binder()}
  hir_span(){return span}
  type_of(){return new Early<Ty>(this.result)}
  get_impl_future_output_ty(){return this.future}
  collect_referenced_late_bound_regions<T extends TypeFoldable<TyCtxt,T>>(t:Binder<T>):BoundRegionKind[]{
    this.visited=Object.is(t.skip_binder(),this.future);
    return [BoundRegionKind.Anon(),BoundRegionKind.Named(new Key())]
  }
  opt_associated_item(){return {is_method:()=>true}}
}
if(import.meta.main){
  const cx=new Ctx();
  for(const r of [first,early,other,bound(BoundVarIndexKind.Bound,1)]){
    const q=NiceRegionError.find_param_with_region(cx,r,other);
    console.log(q?.kind.tag);
  }
  console.log(NiceRegionError.is_return_type_anon(cx,key,key,cx)===span);
  console.log(NiceRegionError.is_self_anon(cx,true,key));
}

import {TyAndLayout,layout_sanity_check} from "../output/rustc_ty_utils/src/layout/invariant"
import {BackendRepr,Variants,TagEncoding,FieldsShape,ty,debug_assertions,type Measure,type Layout,type Ty,type VariantLayout,type LayoutCx,type Repr,type Variant} from "../output/rustc_ty_utils/src/layout/invariant.inputs"

class Unit implements Measure {
  constructor(readonly n:bigint){}
  bytes(){return this.n}
  align_to(a:Measure):Unit{return new Unit((this.n+a.bytes()-1n)/a.bytes()*a.bytes())}
  unsigned_int_max(){return (1n<<(this.n*8n))-1n}
  mul(n:bigint):Unit{return new Unit(this.n*n)}
}
const zero=new Unit(0n),one=new Unit(1n),four=new Unit(4n),eight=new Unit(8n)
const cx:LayoutCx={typing_env:{},tcx(){return context}}
const context={data_layout:{obj_size_bound(){return 1n<<61n}},instantiate_bound_regions_with_erased(value:object){if(!(value instanceof T))throw Error("binder");return value}}
class T implements Ty {
  constructor(readonly fields:TyAndLayout[]=[],readonly binder:T|null=null){}
  display(){return "🌳"}
  debug(){return this.display()}
  kind():ReturnType<Ty["kind"]>{
    const t=this.binder
    return t?{tag:ty.UnsafeBinder,value:{into(){return t}}}:{tag:ty.Bool}
  }
  has_param(){return false}
  is_privately_uninhabited(){return false}
  is_opsem_inhabited(){return true}
  is_enum(){return this.fields.length>0}
  variant_range(){return null}
  discriminant_for_variant(_tcx:object,i:Idx){return {val:BigInt(i.as_u32())}}
  ty_and_layout_field(_this:TyAndLayout,_cx:LayoutCx,i:number){return this.fields[i|0]!}
}
class Idx {
  constructor(readonly i:number){}
  as_u32(){return this.i}
}
const single:VariantLayout={kind:Variants.Single,index:new Idx(0)}
class Fields {
  constructor(readonly kind:FieldsShape,readonly offsets:Unit[]){}
  count(){return this.offsets.length}
  offset(i:number){return this.offsets[i]!}
}
class L implements Layout {
  constructor(readonly n:Unit,readonly a:Unit,readonly repr:Repr,readonly shape:Fields,readonly variants_:VariantLayout=single,readonly trivial=false){}
  size(){return this.n}
  align(){return this.a}
  is_zst(){return this.n.n===0n}
  is_1zst(){return this.is_zst()&&this.a.n===1n}
  has_trivial_abi(){return this.trivial}
  fields(){return this.shape}
  variants(){return this.variants_}
  backend_repr(){return this.repr}
  is_uninhabited(){return false}
  debug(pretty:boolean){return pretty?"L🦀":"L"}
}
const sc={size(){return four},default_align(){return four}}
class Backend<K extends BackendRepr> {
  constructor(readonly kind:K){}
  readonly value=sc
  readonly a=sc
  readonly b=sc
  readonly b_offset=four
  readonly element=sc
  readonly count={as_u64(){return 2n}}
  scalar_platform_align(){return this.kind===BackendRepr.Scalar?four:null}
  scalar_size(){return this.kind===BackendRepr.Scalar?four:null}
}
const scalar:Repr=new Backend(BackendRepr.Scalar)
const pair:Repr=new Backend(BackendRepr.ScalarPair)
const memory:Repr=new Backend(BackendRepr.Memory)
const vector:Repr=new Backend(BackendRepr.SimdVector)
const primitive=new Fields(FieldsShape.Primitive,[])
const basic=new TyAndLayout(new T(),new L(four,four,scalar,primitive))
const zst=new TyAndLayout(new T(),new L(zero,one,memory,primitive))
const two=new L(eight,four,pair,new Fields(FieldsShape.Arbitrary,[four,zero,zero]))
const bad=new L(eight,four,pair,new Fields(FieldsShape.Arbitrary,[zero,zero,zero]))
const check=(l:TyAndLayout)=>layout_sanity_check(cx,l)
check(basic)
check(zst)
check(new TyAndLayout(new T([basic]),new L(four,four,scalar,new Fields(FieldsShape.Arbitrary,[zero]))))
check(new TyAndLayout(new T([basic,zst,basic]),two))
check(new TyAndLayout(new T([],new T()),new L(eight,four,vector,primitive)))
const variant:Variant={size:four,backend_repr:scalar,is_uninhabited(){return false},has_fields(){return true},debug(){return "v{layout:#?}"}}
const variants={iter(){return [variant]},iter_enumerated(){return [{idx:new Idx(0),variant}]}}
const multiple:VariantLayout={kind:Variants.Multiple,tag:sc,tag_encoding:{kind:TagEncoding.Niche,niche_start:1n,untagged_variant:new Idx(0),niche_variants:{contains(){return false}}},variants}
check(new TyAndLayout(new T(),new L(four,four,scalar,primitive,multiple)))
const errors:string[]=[]
function verify(layout:L){
  try{check(new TyAndLayout(new T([basic,zst,basic]),layout))}
  catch(e){errors.push(String(e))}
}
verify(new L(one,four,scalar,primitive))
verify(new L(new Unit(1n<<61n),four,memory,primitive))
verify(new L(four,four,memory,primitive,single,true))
verify(bad)
verify(new L(eight,four,scalar,primitive))
verify(new L(four,four,pair,primitive,multiple))
console.log(debug_assertions,errors.length,errors.join("\n"))

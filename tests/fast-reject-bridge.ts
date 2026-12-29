import {DeepRejectCtxt,SimplifiedType,TreatParams,def,simplify_type} from "../output/rustc_middle/src/ty/fast_reject";
import {key,type TyCtxt,type DefId} from "../output/rustc_middle/src/ty/fast_reject.api";
import {Children} from "../output/rustc_middle/src/traits/specialization_graph";
import {TagData,type Type,type TypeVisitor,type TyKind} from "../output/rustc_type_ir/src/fast_reject.api";
import {DeepRejectCtxt as Generic,SimplifiedType as Original} from "../output/rustc_type_ir/src/fast_reject";

class ItemType implements Type<TyCtxt>{
    constructor(private readonly name:TyKind<TyCtxt>){}
    kind(){return this.name}
    has_regions(){return false}
    has_non_region_infer(){return false}
    is_known_rigid(){return true}
    is_integral(){return false}
    is_floating_point(){return false}
    visit_with(v:TypeVisitor<TyCtxt>){return v.visit_ty(this)}
    super_visit_with(_v:TypeVisitor<TyCtxt>):never{throw Error("unexpected descent")}
}
class Item{
    constructor(readonly index:number,readonly krate:number){}
    into(){return this}
}
class Context implements TyCtxt{
    declare readonly Ty:TyCtxt["Ty"];
    declare readonly GenericArg:TyCtxt["GenericArg"];
    declare readonly GenericArgs:TyCtxt["GenericArgs"];
    declare readonly DefId:DefId;
    declare readonly ImplId:DefId;
    trait_is_auto(){return false}
    next_trait_solver_globally(){return true}
    impl_trait_ref(id:DefId){
        const self=new ItemType(TagData.Foreign<TyCtxt>(new Item(id.index,id.krate)))
        return {skip_binder:()=>({self_ty:()=>self})}
    }
}

const id=new Item(0xffff_fffe,0x7fff_ffff),equal=new Item(id.index,id.krate),other=new Item(id.index,id.krate-1)
const child=new Children(),cx:TyCtxt=new Context()
const t=new ItemType(TagData.Foreign<TyCtxt>(id)),b=new ItemType(TagData.Bool<TyCtxt>())
const a:SimplifiedType=simplify_type(cx,t,TreatParams.AsRigid)!
const compare:DeepRejectCtxt<false,true>=DeepRejectCtxt.relate_rigid_infer(cx)
console.log(Generic===DeepRejectCtxt,Original===SimplifiedType,def(a)===id,compare.types_may_unify(t,t),compare.types_may_unify(t,b))
child.non_blanket_impls.set(key(a),[])
console.log(child.non_blanket_impls.has(key(SimplifiedType.Foreign(equal))),child.non_blanket_impls.has(key(SimplifiedType.Foreign(other))),child.non_blanket_impls.has(key(SimplifiedType.Adt(id))))
console.log(key(SimplifiedType.Bool),key(SimplifiedType.Int(5)),key(a))

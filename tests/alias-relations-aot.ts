import { AliasTerm,descr,is_type,is_trait_projection,AliasTermKind } from "../output/rustc_type_ir/src/term_kind"
import {ty,ConstKind,alias} from "../output/rustc_type_ir/src/term_kind.api"
class Id {
 constructor(readonly n:number){}
 debug(){return "🍵"+this.n}
 into(){return this.n}
}
class Value {
 constructor(readonly n:number){}
 into(){return this.n}
 into_arg(){return new G(this)}
}
class G {
 constructor(readonly ty:Value){}
 into(){return this}
}
class Values {
 constructor(readonly items:G[]){}
 type_at(i:number){if(i!==(i|0)||i<0||i>=this.items.length)throw RangeError();return this.items[i|0]!.ty}
 iter(){return new Iter(this.items)}
}
class Iter{
 constructor(readonly items:G[]){}
 [Symbol.iterator](){return this.items.values()}
 chain(rest:Iterable<G>){return this.items.concat(Array.from(rest))}
 skip(n:number){return this.items.slice(n)}
}
class Cx{
 declare Ty:Value
 declare GenericArg:G
 declare GenericArgs:Values
 declare Term:number
 declare TraitId:number
 declare TraitAssocTermId:number
 declare InherentAssocTermId:number
 declare FreeTermAliasId:number
 declare TraitAssocTyId:Id
 declare TraitAssocConstId:Id
 declare InherentAssocTyId:Id
 declare InherentAssocConstId:Id
 declare FreeTyAliasId:Id
 declare FreeConstAliasId:Id
 declare OpaqueTyId:Id
 declare AnonConstId:Id
 declare GenericArgsSlice:G[]
 declare TraitRef:number
 checked=0
 mk_args_from_iter(values:Iterable<G>){return new Values(Array.from(values))}
 debug_assert_alias_term_args_compatible(kind:AliasTermKind<Cx>,args:Values){this.checked+=kind.def_id.n+args.items.length}
 projection_parent(n:number){return n+1}
 trait_ref_and_own_args_for_alias(n:number,args:Values):[number,G[]]{return [n,args.items.slice(1)]}
 readonly types:{Ty:{new_alias(interner:Cx,rigid:ty.IsRigid,a:ty.AliasTy<Cx>):Value}}={Ty:{new_alias(interner:Cx,rigid:ty.IsRigid,a:ty.AliasTy<Cx>){return new Value(a.kind.def_id.n+(rigid===ty.IsRigid.Yes?1:0))}}}
 mk_ct_from_kind(k:ConstKind<Cx>){return new Value(k.alias_const.kind.def_id.n+(k.is_rigid===ty.IsRigid.Yes?2:0))}
}
const cx=new Cx()
const args=new Values([new G(new Value(5)),new G(new Value(8))])
const def_id=new Id(9)
function use(k:AliasTermKind<Cx>){
 const term=AliasTerm.new_from_args(cx,k,args)
 console.log(descr(k),is_type(k),is_trait_projection(k),term.to_term(cx,ty.IsRigid.Yes))
 if(is_type(k)) console.log(AliasTerm.fromTy<Cx>(term.expect_ty()).kind.tag)
 else console.log(AliasTerm.fromConst<Cx>(term.expect_ct()).kind.tag)
 if(is_trait_projection(k)){
   console.log(term.trait_def_id(cx),term.trait_ref(cx),term.own_args(cx).length,term.with_replaced_self_ty(cx,new Value(7)).self_ty().n)
 }
 return term
}
console.log(use(alias<Cx>({tag:"ProjectionTy",def_id})).expect_projection_ty_def_id().n)
console.log(use(alias<Cx>({tag:"ProjectionConst",def_id})).expect_projection_def_id())
console.log(use(alias<Cx>({tag:"FreeTy",def_id})).expect_free_def_id())
console.log(use(alias<Cx>({tag:"FreeConst",def_id})).expect_free_def_id())
console.log(use(alias<Cx>({tag:"OpaqueTy",def_id})).expect_opaque_ty_def_id().n)
console.log(use(alias<Cx>({tag:"InherentTy",def_id})).rebase_inherent_args_onto_impl(args,cx).items.length)
console.log(use(alias<Cx>({tag:"InherentConstSelf",def_id})).rebase_inherent_args_onto_impl(args,cx).items.length)
console.log(use(alias<Cx>({tag:"InherentConstImpl",def_id})).expect_inherent_def_id())
const anon=use(alias<Cx>({tag:"AnonConst",def_id})).with_args(cx,args)
for(let i=0;i<8;i++){
 try{
  if(i===0)anon.expect_ty()
  if(i===1)anon.expect_opaque_ty_def_id()
  if(i===2)anon.expect_inherent_def_id()
  if(i===3)anon.expect_projection_ty_def_id()
  if(i===4)anon.expect_free_def_id()
  if(i===5)anon.expect_projection_def_id()
  if(i===6)anon.self_ty()
  if(i===7)anon.rebase_inherent_args_onto_impl(args,cx)
 }catch(e){console.log(String(e))}
}
console.log(cx.checked)

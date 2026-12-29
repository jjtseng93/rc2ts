import {crate_inherent_impls,crate_inherent_impls_validity_check,crate_incoherent_impls,inherent_impls} from "../output/rustc_hir_analysis/src/coherence/inherent_impls";
import {hir,ty,type Attr,type DefId,type LocalDefId,type Ty,type TyCtxt,type Diagnostic,RustcHasIncoherentInherentImpls,RustcAllowIncoherentImpl} from "../output/rustc_hir_analysis/src/coherence/inherent_impls.api";
import {SimplifiedType} from "../output/rustc_middle/src/ty/fast_reject";

class Local implements LocalDefId{
    constructor(readonly local_def_index:number){}
    debug(){return "local("+this.local_def_index+")"}
    to_def_id(){return new Global(this.local_def_index,0,[])}
}
class Global implements DefId{
    constructor(readonly index:number,readonly krate:number,private attrs:Attr[]){}
    as_local(){return this.krate===0?new Local(this.index):null}
    into(){return this}
    get_attrs(){return this.attrs}
    did(){return this}
    def_id(){return this}
    principal_def_id(){return this}
}
class Predicates{constructor(readonly id:Global|null){} principal_def_id(){return this.id}}
class Value implements Ty{
    constructor(private readonly data:ty.TyKind<TyCtxt>){}
    kind(){return this.data}
    to_string(){return this.data.tag}
    debug(){return "型別🦀("+this.data.tag+")"}
    is_integral(){return this.data.tag==="Int"||this.data.tag==="Uint"}
    is_floating_point(){return this.data.tag==="Float"}
    is_known_rigid(){return !["Param","Alias","Error","Bound","Infer","Placeholder"].includes(this.data.tag)}
    has_non_region_infer(){return this.data.tag==="Infer"}
    has_regions(){return this.data.tag==="Ref"||this.data.tag==="Dynamic"}
    visit_with(v:ty.TypeVisitor<TyCtxt>){return v.visit_ty(this)}
    super_visit_with():never{throw Error("unexpected recursive visitor")}
}
class Path{readonly tag="Path" as const;readonly path;constructor(id:DefId){this.path={tag:"Resolved" as const,path:{res:{tag:"Def" as const,kind:"TyAlias",def_id:id}}}}}
class Mark{constructor(readonly lo:number,readonly hi:number){}}
class Context implements TyCtxt{
    declare readonly Ty:Ty;
    declare readonly DefId:DefId;
    declare readonly ImplId:DefId;
    declare readonly AdtDef:TyCtxt["AdtDef"];
    declare readonly AliasKind:TyCtxt["AliasKind"];
    declare readonly GenericArgs:TyCtxt["GenericArgs"];
    declare readonly GenericArg:TyCtxt["GenericArg"];
    private readonly ids:hir.ItemId[]=[];
    readonly errors=new Array<Diagnostic>();
    readonly arena={alloc<T>(x:T){return x},alloc_from_iter(list:DefId[]){return list}};
    private result:ReturnType<typeof crate_inherent_impls>|null=null;
    constructor(readonly tys:Value[],private attrs:boolean,private core:boolean){
        for(let i=0;i<tys.length;i++)this.ids.push({owner_id:{def_id:new Local(i)}})
    }
    trait_is_auto(){return false}
    next_trait_solver_globally(){return false}
    impl_trait_ref():never{throw Error("unexpected trait lookup")}
    hir_free_items(){return this.ids}
    def_kind(id:DefId){return {tag:"Impl",of_trait:id.index===0} as const}
    features(){return this}
    rustc_attrs(){return this.attrs}
    hir_rustc_coherence_is_core(){return this.core}
    dcx(){return this}
    emit_err(d:Diagnostic){this.errors.push(d);return {reported:d.code+":"+d.fields.span.lo}}
    def_span(id:DefId){
        const i=id.index
        return new Mark(i,i+1)
    }
    associated_item_def_ids(id:DefId):readonly DefId[]{
        const i=id.index
        return [new Global(i+20,0,i%2===0?[{tag:0,v0:{tag:RustcAllowIncoherentImpl,v0:this.def_span(id)}}]:[])]
    }
    type_of(id:DefId){
        const value=this.tys[id.index|0]!
        return {instantiate_identity(){return {skip_norm_wip(){return value}}},skip_binder(){return value}}
    }
    hir_node_by_def_id(id:LocalDefId){
        const kind:hir.SelfTy=new Path(id.to_def_id())
        return {expect_item(){return {expect_impl(){return {self_ty:{kind}}}}}}
    }
    peel_off_free_alias_tys(t:Ty){
        let k=t.kind()
        while(k.tag==="Alias"&&k.alias.kind.tag==="Free"){
            t=this.type_of(k.alias.kind.def_id).skip_binder()
            k=t.kind()
        }
        return t
    }
    def_path_str(id:DefId){return "別名"+id.index}
    crate_inherent_impls(){return this.result??=crate_inherent_impls(this)}
}
const flag=new Value(ty.TagData.Bool<TyCtxt>()),ref=new Value(ty.TagData.Ref<TyCtxt>(0,flag,0))
const local=new Global(152,0,[]),outside=new Global(77,3,[{tag:0,v0:RustcHasIncoherentInherentImpls}])
const list:TyCtxt["GenericArgs"]={iter(){return []},as_slice(){return []}}
const adt=new Value(ty.TagData.Adt<TyCtxt>(local,list))
const pat=new Value(ty.TagData.Pat<TyCtxt>(adt,0))
const ok=new Value(ty.TagData.Foreign<TyCtxt>(outside)),denied=new Value(ty.TagData.Foreign<TyCtxt>(new Global(1,5,[])))
const dyn=new Value(ty.TagData.Dynamic<TyCtxt>(new Predicates(local),0)),empty=new Value(ty.TagData.Dynamic<TyCtxt>(new Predicates(null),0))
const nominal=new Value(ty.TagData.Param<TyCtxt>(42))
const c=new Context([flag,pat,ok,ok,flag,flag,dyn,denied,empty,nominal],true,false)
console.log(crate_inherent_impls_validity_check(c).error?.reported,c.errors.length)
for(const e of c.errors)console.log(e.tag,e.code,e.fields.span.lo)
const localImpls=inherent_impls(c,new Local(152));console.log(localImpls[0]?.index,localImpls[1]?.index,inherent_impls(c,new Local(99)).length)
console.log(crate_incoherent_impls(c,SimplifiedType.Foreign(new Global(77,3,[])))[0]?.index,crate_incoherent_impls(c,SimplifiedType.Bool)[0]?.index)
const d=new Context([flag,ok,ref],false,false)
console.log(crate_inherent_impls_validity_check(d).error?.reported)
for(const e of d.errors){
    if(e.tag==="InherentTyOutsideNew"||e.tag==="InherentPrimitiveTy")console.log(e.code,e.fields.note?.message)
}
const core=new Context([flag,flag,flag],false,true)
console.log(crate_incoherent_impls(core,SimplifiedType.Bool).length,core.errors.length)
try{crate_inherent_impls(new Context([flag,new Value(ty.TagData.Infer<TyCtxt>({tag:"IntVar"}))],false,false))}catch(e){console.log(String(e))}

const indirect=new Value(ty.TagData.Alias<TyCtxt>(0,{kind:{tag:"Free",def_id:new Global(1,0,[])},args:list}))
const opaque=new Value(ty.TagData.Alias<TyCtxt>(0,{kind:{tag:"Opaque",def_id:new Global(2,0,[])},args:list}))
const aliases=new Context([flag,pat,indirect,opaque],false,true)
console.log(inherent_impls(aliases,new Local(152)).length,aliases.errors[0]?.code,crate_incoherent_impls(aliases,SimplifiedType.Bool).length)
const relevant=c.errors[0]
if(relevant?.tag==="InherentTyOutsideRelevant")console.log(relevant.primary,relevant.fields.help_span.lo,relevant.helps[1]?.field)

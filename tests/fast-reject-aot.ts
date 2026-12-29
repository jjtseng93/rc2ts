import {DeepRejectCtxt,simplify_type,def,is_trivially_ground_ty,TreatParams,trait_impl_trivially_ground_self_ty} from "../output/rustc_type_ir/src/fast_reject";
import {TagData,type TyKind,type Arg,type Const,type Interner,type TypeVisitor,ControlFlow} from "../output/rustc_type_ir/src/fast_reject.api";

class SampleTy{
    constructor(readonly description:TyKind<Context>,private infer=false){}
    kind(){return this.description}
    has_regions(){return this.description.tag==="Ref"}
    has_non_region_infer(){return this.infer||this.description.tag==="Infer"}
    is_known_rigid(){return !["Error","Infer","Alias","Param","Bound","Placeholder"].includes(this.description.tag)}
    is_integral(){return this.description.tag==="Int"||this.description.tag==="Uint"}
    is_floating_point(){return this.description.tag==="Float"}
    visit_with(v:TypeVisitor<Context>){return v.visit_ty(this)}
    super_visit_with(v:TypeVisitor<Context>):ControlFlow{
        const k=this.kind()
        switch(k.tag){
        case "Array":if(!k.ty.visit_with(v).is_continue())return ControlFlow.Break();return v.visit_const(k.len)
        case "RawPtr":case "Slice":return k.ty.visit_with(v)
        case "Tuple":for(const a of k.ts.iter())if(!v.visit_ty(a).is_continue())return ControlFlow.Break();return ControlFlow.Continue()
        case "Adt":return k.args.visit_with(v)
        default:throw Error("not a composite")
        }
    }
}
class ID{
    constructor(readonly n:number){}
    into(){return this.n}
    def_id(){return this}
    principal_def_id(){return this}
}
class Context implements Interner<Context>{
    declare readonly Ty:SampleTy;
    declare readonly GenericArg:GenericArg;
    declare readonly GenericArgs:Args;
    declare readonly DefId:number;
    declare readonly ImplId:SampleTy;
    trait_is_auto(id:ID){return id.n===0}
    calls=0;
    next_trait_solver_globally(){this.calls++;return false}
    impl_trait_ref(v:SampleTy){return {skip_binder(){return {self_ty(){return v}}}}}
}
class Gen<const K extends string,T,C>{constructor(readonly tag:K,readonly ty:T,readonly ct:C){}}
class GenericArg{
    constructor(readonly k:ReturnType<Arg<Context>["arg_kind"]>){}
    arg_kind(){return this.k}
    visit_with(v:TypeVisitor<Context>):ControlFlow{const b=this.k;if(b.tag==="Type")return v.visit_ty(b.ty);if(b.tag==="Const")return v.visit_const(b.ct);return ControlFlow.Continue()}
    debug(){return "🦀"+this.k.tag}
}
class Args{
    private readonly args:GenericArg[]=[];constructor(readonly a:GenericArg,readonly b?:GenericArg){this.args.push(a);if(b)this.args.push(b)}
    visit_with(v:TypeVisitor<Context>):ControlFlow{return this.a.visit_with(v).is_continue()?this.b?this.b.visit_with(v):ControlFlow.Continue():ControlFlow.Break()}
    iter(){return this.args}
    no_bound_vars(){return this}
    unwrap(){return this}
    as_slice(){return this.args}
}
class List{
    private readonly size:number;constructor(private readonly tys:SampleTy[]){this.size=tys.length}
    iter(){return this.tys}
    len(){return this.size}
    skip_binder(){return this}
    inputs(){let a:SampleTy[]=[];for(let i=0;i+1<this.tys.length;i++)a.push(this.tys[i]!);return new List(a)}
    get inputs_and_output(){return this}
}
class Tree{
    constructor(private readonly tag:"Leaf"|"Branch"){}
    value_kind(){return {tag:this.tag}}
    valtree(){return this}
}
class Constant{
    constructor(private readonly val:Tree){}
    const_kind():ReturnType<Const<Context>["const_kind"]>{return {tag:"Value",Value:[this.val]}}
}
const cx=new Context(),rigid=DeepRejectCtxt.relate_rigid_rigid(cx),infer=DeepRejectCtxt.relate_infer_infer(cx),ri=DeepRejectCtxt.relate_rigid_infer(cx)
const flag=new SampleTy(TagData.Bool<Context>()),ch=new SampleTy(TagData.Char<Context>()),par=new SampleTy(TagData.Param<Context>(0)),num=new SampleTy(TagData.Int<Context>(0)),iv=new SampleTy(TagData.Infer<Context>({tag:"IntVar"}))
const leaf=new Constant(new Tree("Leaf")),branch=new Constant(new Tree("Branch"))
const seq=new SampleTy(TagData.Array<Context>(ch,leaf)),seq2=new SampleTy(TagData.Array<Context>(ch,branch))
const args=new Args(new GenericArg(new Gen("Type",flag,null)),new GenericArg(new Gen("Const",null,leaf)))
const args2=new Args(new GenericArg(new Gen("Type",par,null)),new GenericArg(new Gen("Const",null,leaf)))
const id=new ID(123),obj=new SampleTy(TagData.Adt<Context>(id,args)),obj2=new SampleTy(TagData.Adt<Context>(id,args2))
const tuple=new SampleTy(TagData.Tuple<Context>(new List([ch,flag]))),tuple2=new SampleTy(TagData.Tuple<Context>(new List([ch,par])))
const fn1=new SampleTy(TagData.FnPtr<Context>(new List([ch,flag]),0)),fn2=new SampleTy(TagData.FnPtr<Context>(new List([ch,par]),0))
console.log(rigid.types_may_unify(flag,ch),infer.types_may_unify(flag,par),ri.types_may_unify(par,flag),ri.types_may_unify_with_depth(ch,flag,0))
console.log(rigid.types_may_unify(iv,ch),rigid.types_may_unify(num,iv))
console.log(is_trivially_ground_ty<Context>(seq),is_trivially_ground_ty<Context>(seq2),rigid.types_may_unify(seq,seq2))
console.log(rigid.types_may_unify(obj,obj2),ri.types_may_unify(obj,obj2),infer.args_may_unify(args2,args),trait_impl_trivially_ground_self_ty(cx,obj)===obj)
console.log(rigid.types_may_unify(tuple,tuple2),ri.types_may_unify(tuple,tuple2),rigid.types_may_unify(fn1,fn2),ri.types_may_unify(fn1,fn2))
const d1=new SampleTy(TagData.FnDef<Context>(id,args)),d2=new SampleTy(TagData.FnDef<Context>(id,args2))
console.log(ri.types_may_unify(d1,d2))
for(const t of [flag,ch,obj,par,num,iv,seq,tuple,fn1]){
    const v=simplify_type(cx,t,TreatParams.AsRigid)
    if(v!==null)console.log(v.tag,def(v))
}
const alias=new SampleTy(TagData.Alias<Context>(0,{kind:3,args}))
const alias2=new SampleTy(TagData.Alias<Context>(0,{kind:3,args:args2}))
const ai=new Args(new GenericArg(new Gen("Type",iv,null)))
const weak=new SampleTy(TagData.Alias<Context>(1,{kind:4,args:ai}),true)
console.log(rigid.types_may_unify(alias,alias2),ri.types_may_unify(alias,alias2),rigid.types_may_unify(ch,weak))
console.log(simplify_type(cx,alias,TreatParams.AsRigid)?.tag,cx.calls,simplify_type(cx,weak,TreatParams.InstantiateWithInfer),cx.calls,simplify_type(cx,weak,TreatParams.AsRigid),cx.calls)
const ref1=new SampleTy(TagData.Ref<Context>(0,ch,0)),ref2=new SampleTy(TagData.Ref<Context>(1,ch,1))
const dyn=new SampleTy(TagData.Dynamic<Context>(id,0)),auto=new SampleTy(TagData.Dynamic<Context>(new ID(0),0))
const pattern=new SampleTy(TagData.Pat<Context>(dyn,0))
console.log(rigid.types_may_unify(ref1,ref2),is_trivially_ground_ty<Context>(ref1),rigid.types_may_unify(auto,dyn))
console.log(simplify_type(cx,auto,TreatParams.AsRigid)?.tag,def(simplify_type(cx,pattern,TreatParams.AsRigid)!))
let deep=ch
for(let i=0;i<63;i++)deep=new SampleTy(TagData.Slice<Context>(deep))
console.log(is_trivially_ground_ty<Context>(deep),is_trivially_ground_ty<Context>(new SampleTy(TagData.Slice<Context>(deep))))
const bad=new Args(new GenericArg(new Gen("Type",ch,null)),new GenericArg(new Gen("Type",ch,null)))
console.log(rigid.args_may_unify(args,bad),rigid.args_may_unify(ai,ai))
try{rigid.args_may_unify(args,new Args(args.a,args.a))}catch(e){console.log(String(e))}
try{rigid.types_may_unify(ch,new SampleTy(TagData.View<Context>(id,args,ch)))}catch(e){console.log(String(e))}
console.log(rigid.args_may_unify(args,args))

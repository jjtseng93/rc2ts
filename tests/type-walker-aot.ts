import {Option} from "../src/compat";
import {impl} from "../output/rustc_type_ir/src/walk";
import {Rows,MappedRows,FlatRows,Term as TermT,Interner,GenericArg,ConstKind,TyKind,Predicate,Pattern,ty} from "../output/rustc_type_ir/src/walk.api";

type I=Interner
class Arg implements GenericArg<I>{
    constructor(readonly name:string,private value:ReturnType<GenericArg<I>["kind"]>){}
    kind(){return this.value}
}
function ck<T extends ConstKind<I>>(value:T){return value}
function mk<T extends TyKind<I>>(value:T){return value}
class Ty{
    private ref:Arg|null=null
    constructor(readonly name:string,private value:TyKind<I>){}
    kind(){return this.value}
    into():Arg{return this.ref??=new Arg(this.name,{tag:1,ty:this,lt:null,ct:null})}
}
class Const{
    private ref:Arg|null=null
    constructor(readonly name:string,private value:ConstKind<I>){}
    kind(){return this.value}
    into():Arg{return this.ref??=new Arg(this.name,{tag:2,ty:null,lt:null,ct:this})}
}
class Lifetime{
    ref=new Arg("'a",{tag:0,ty:null,lt:this,ct:null})
    into(){return this.ref}
}
class PredicateBinder<T>{constructor(private v:T){}skip_binder(){return this.v}}
class Sig<T>{constructor(private v:T){}skip_binder(){return this.v}}
class Binder<T>{
    constructor(private v:T){}
    skip_binder(){return this.v}
    no_bound_vars(){return Option(this.v)}
}
class Pat implements Pattern<I>{
    constructor(private value:ReturnType<Pattern<I>["kind"]>){}
    kind(){return this.value}
}
class Term{
    constructor(private value:ReturnType<TermT<I>["kind"]>){}
    kind(){return this.value}
}
const lt=new Lifetime()
const a=new Ty("🦀",mk({tag:ty.Bool,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),b=new Ty("b",mk({tag:ty.Char,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),c=new Ty("c",mk({tag:ty.Int,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null}))
const zero=new Const("0",ck({tag:ty.ConstKind.Param,ct:null,cv:null,expr:null})),one=new Const("1",ck({tag:ty.ConstKind.Value,ct:null,cv:{ty:()=>a},expr:null}))
const args=new Rows<GenericArg<I>>([a.into(),b.into(),c.into()])
const array=new Ty("array",mk({tag:ty.Array,ty:b,len:one,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null}))
const tuple=new Ty("tuple",mk({tag:ty.Tuple,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:new MappedRows([array,a,c,b]),sig_tys:null,bound_ty:null}))
const dyn=new Ty("dyn",mk({tag:ty.Dynamic,ty:null,len:null,pat:null,lt:lt,alias_ty:null,obj:new FlatRows([
    new PredicateBinder<Predicate<I>>({tag:ty.ExistentialPredicate.Trait,tr:{args},id:null,args:null,term:null}),
    new PredicateBinder<Predicate<I>>({tag:ty.ExistentialPredicate.AutoTrait,tr:null,id:13,args:null,term:null}),
    new PredicateBinder<Predicate<I>>({tag:ty.ExistentialPredicate.Projection,tr:null,id:null,args:new Rows<GenericArg<I>>([zero.into()]),term:new Term({tag:0,ty:array})}),
]),args:null,ts:null,sig_tys:null,bound_ty:null}))
const pat=new Pat({tag:ty.PatternKind.Range,start:zero,end:one})
const patTy=new Ty("pattern",mk({tag:ty.Pat,ty:c,len:null,pat:pat,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null}))
const rest=[
    new Ty("Slice",mk({tag:ty.Slice,ty:b,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),
    new Ty("Raw",mk({tag:ty.RawPtr,ty:a,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),
    new Ty("Ref",mk({tag:ty.Ref,ty:a,len:null,pat:null,lt:lt,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),
    new Ty("Alias",mk({tag:ty.Alias,ty:null,len:null,pat:null,lt:null,alias_ty:{args},obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),
    new Ty("Closure",mk({tag:ty.Closure,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:args,ts:null,sig_tys:null,bound_ty:null})),
    new Ty("FnDef",mk({tag:ty.FnDef,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:new Binder(args),ts:null,sig_tys:null,bound_ty:null})),
    new Ty("FnPtr",mk({tag:ty.FnPtr,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:new Sig({inputs_and_output:new MappedRows([b,c])}),bound_ty:null})),
    new Ty("Unsafe",mk({tag:ty.UnsafeBinder,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:new Binder(a)})),
    new Ty("Or",mk({tag:ty.Pat,ty:a,len:null,pat:new Pat({tag:ty.PatternKind.Or,pats:{iter:()=>[pat]}}),lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),
    new Ty("Expr",mk({tag:ty.Array,ty:a,len:new Const("e",ck({tag:ty.ConstKind.Expr,ct:null,cv:null,expr:{args:()=>args}})),pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),
    new Ty("AliasC",mk({tag:ty.Array,ty:a,len:new Const("x",ck({tag:ty.ConstKind.Alias,ct:{args},cv:null,expr:null})),pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:null,sig_tys:null,bound_ty:null})),
]
const extra=new Ty("extra",mk({tag:ty.Tuple,ty:null,len:null,pat:null,lt:null,alias_ty:null,obj:null,args:null,ts:new MappedRows(rest),sig_tys:null,bound_ty:null}))
const f=impl<I>()
function walk(root:Arg,skip=false){
    const w=f.new(root),out:string[]=[]
    for(let x=f.next(w);x!==null;x=f.next(w)){
        if(x instanceof Arg)out.push(x.name)
        if(skip&&x===array.into())f.skip_current_subtree(w)
    }
    console.log(out.join(","))
}
walk(tuple.into())
walk(tuple.into(),true)
walk(dyn.into())
walk(patTy.into())
walk(extra.into())

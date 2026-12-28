import {impl,undo_log,fudge,type CombinedSnapshot} from "../output/rustc_infer/src/infer/snapshot/mod";
import {DeepResolverIgnoringRegions} from "../output/rustc_infer/src/infer/resolve";
import {TyKind,ConstTag,InferTy,InferConst,RegionKind,Ok,Err,
    type Result,type TypeFolder,type FallibleTypeFolder,type TyCtxt,type Ty,type Const,type Region,type Clauses,type TypeFoldable} from "../output/rustc_infer/src/infer/resolve.inputs";
import type {InferCtxt,InferCtxtInner,RegionVariableOrigin,TypeVariableOrigin,ConstVariableOrigin} from "../output/rustc_infer/src/infer/snapshot/@fudge";
import {Range,Vec,Tag,From} from "../src/snapshot";
const direct=From<undo_log.UndoLog<string>>()(null);

type I=TyCtxt<string>;
type Folder=TypeFolder<I>;
type Try=FallibleTypeFolder<I>;
class Context {
    declare readonly Ty:Ty<string>;
    declare readonly Const:Const<string>;
    declare readonly Region:Region<string>;
    declare readonly Clauses:Clauses<string>;
}
export class Life {
    clone(){return this;}
    has_type_flags(_flags:number){return this.has_infer();}

    has_infer(){return true;}
    debug(){return "推論🦀";}
    super_fold_with(_f:Folder){return this;}
    try_super_fold_with<F extends Try>(_f:F){return Ok(this);}
    readonly tag=RegionKind.ReVar;
    constructor(readonly vid:number){}
    kind(){return this;}
    has_non_region_infer(){return false;}
    fold_with(f:Folder):Region<string>{return f.fold_region(this);}
    try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Region<string>,E>{return f.try_fold_region(this);}
}
class Payload<T>{constructor(readonly tag:T,readonly vid:number){}}
export class Variable {
    clone(){return this;}
    has_type_flags(_flags:number){return this.has_infer();}
    has_non_region_infer(){return true;}
    has_infer(){return true;}
    debug(){return "推論🦀";}
    super_fold_with(_f:Folder){return this;}
    try_super_fold_with<F extends Try>(_f:F){return Ok(this);}
    constructor(readonly tag:InferTy,readonly vid:number){}
    kind(){return {tag:TyKind.Infer as const,value:new Payload(this.tag,this.vid)};}
    fold_with(f:Folder):Ty<string>{return f.fold_ty(this);}
    try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Ty<string>,E>{return f.try_fold_ty(this);}
}
export class Constant {
    clone(){return this;}
    has_type_flags(_flags:number){return this.has_infer();}
    has_non_region_infer(){return true;}
    has_infer(){return true;}
    debug(){return "推論🦀";}
    super_fold_with(_f:Folder){return this;}
    try_super_fold_with<F extends Try>(_f:F){return Ok(this);}
    readonly tag=InferConst.Var;
    constructor(readonly vid:number){}
    kind(){return {tag:ConstTag.Infer as const,value:new Payload(this.tag,this.vid)};}
    fold_with(f:Folder):Const<string>{return f.fold_const(this);}
    try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Const<string>,E>{return f.try_fold_const(this);}
}
export class Batch {
    clone(){return this;}
    has_type_flags(_flags:number){return this.has_infer();}
    has_non_region_infer(){return true;}
    has_infer(){return true;}
    debug(){return "推論🦀";}
    super_fold_with(_f:Folder){return this;}
    try_super_fold_with<F extends Try>(_f:F){return Ok(this);}
    constructor(readonly types:Ty<string>[],readonly ct:Const<string>,readonly life:Region<string>){}
    fold_with(f:Folder):Batch{
        const result:Ty<string>[]=[];
        const ct=this.ct,region=this.life;
        if(!(ct instanceof Constant)||!(region instanceof Life))throw Error("unexpected term");
        if(f instanceof DeepResolverIgnoringRegions){
            for(const t of this.types){
                if(!(t instanceof Variable))throw Error("unexpected ty");
                result.push(f.fold_ty(t));
            }
            return new Batch(result,f.fold_const(ct),f.fold_region(region));
        }
        for(const t of this.types){
            if(!(t instanceof Variable))throw Error("unexpected ty");
            result.push(f.fold_ty(t));
        }
        return new Batch(result,f.fold_const(ct),f.fold_region(region));
    }
    try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<Batch,E>{
        const result:Ty<string>[]=[];
        for(const t of this.types){
            const item=f.try_fold_ty(t);
            if(!item.ok)return item;
            result.push(item.value);
        }
        const ct=f.try_fold_const(this.ct);
        if(!ct.ok)return ct;
        const life=f.try_fold_region(this.life);
        if(!life.ok)return life;
        return Ok(new Batch(result,ct.value,life.value));
    }
}
class Table<const K extends string>{
    constructor(readonly store:Store,readonly kind:K){}
    len(){return this.store.count;}
    probe_value(i:number){
        if(this.store.known)return {tag:"Known" as const,value:new Constant(i),origin:undefined};
        const origin={span:4n,param_def_id:i};own.set(origin,"const 4");
        return {tag:"Unknown" as const,value:undefined,origin,universe:1};
    }
}
class Storage{
    log:object[]=[];
    reverse(x:object){this.log.push(x);}
    finalize_rollback(){this.out.push("done");}
    constructor(readonly out:string[]){}
}
const addVar={rust_type:"region_constraints::UndoLog" as const,value:"AddVar"};
const own=new Map<object,string>();
class Store {
    count=1;
    unified=false;
    occupied=false;
    known=false;
    universe=0;
    readonly out:string[]=[];

    readonly constants=new Table(this,"ConstVidKey");
    readonly ints=new Table(this,"IntVid");
    readonly floats=new Table(this,"FloatVid");
    readonly float_origin_origin_storage=Vec.new<readonly [span:bigint,lint_id:number|null]>();
    readonly undo_log:undo_log.InferCtxtUndoLogs<string>;
    readonly opaque_type_storage={
        pop_duplicate_entry:()=>{this.out.push("duplicate");},
        remove:()=>{this.occupied=false;},
    };
    readonly type_variable_storage=new Storage(this.out);
    readonly const_unification_storage=new Storage(this.out);
    readonly int_unification_storage=new Storage(this.out);
    readonly float_unification_storage=new Storage(this.out);
    readonly region_constraint_storage={
        unwrap:()=>this,
    };
    readonly unification_table=new Storage(this.out);
    reverse(x:{value:string}){
        if(x===addVar){this.count--;this.out.push("pop");}
    }
    readonly projection_cache=new Storage(this.out);
    readonly type_outlives_constraints:InferCtxtInner<string>["type_outlives_constraints"]=Vec.new();
    readonly region_assumptions:InferCtxtInner<string>["region_assumptions"]=Vec.new();
    readonly hir_typeck_potentially_region_dependent_goals:InferCtxtInner<string>["hir_typeck_potentially_region_dependent_goals"]=Vec.new();
    readonly regions={
        num_region_vars:()=>this.count,
        start_snapshot:()=>({any_unifications:this.unified}),
        rollback_to:(v:{any_unifications:boolean})=>{this.unified=v.any_unifications;},
        region_constraints_added_in_snapshot:(s:undo_log.Snapshot<string>)=>undo_log.impl(this.undo_log).region_constraints_in_snapshot(s).next()!==null,
        vars_since_snapshot:(n:number):[Range<number>,Vec<RegionVariableOrigin<string>>]=>{
            const origins=Vec.new<RegionVariableOrigin<string>>();
            for(let i=n;i<this.count;i++){const item={rust_type:"RegionVariableOrigin" as const,value:"區域"+i};own.set(item,"region");origins.push(item);}
            return [new Range(n,this.count),origins];
        },
    };
    borrow(){return this;}
    borrow_mut(){return this;}
    len(){return this.count;}
    type_variables(){return this;}
    probe(_vid:number){return {is_unknown(){return true;}};}
    num_vars(){return this.count;}
    vars_since_snapshot(n:number):[Range<number>,Vec<TypeVariableOrigin>]{
        const v=Vec.new<TypeVariableOrigin>();
        for(let i=n;i<this.count;i++){const item={span:2n,param_def_id:i};own.set(item,"ty 2");v.push(item);}
        return [new Range(n,this.count),v];
    }
    int_unification_table(){return this.ints;}
    float_unification_table(){return this.floats;}
    const_unification_table(){return this.constants;}
    unwrap_region_constraints(){return this.regions;}
    get(){return this.universe;}
    set(v:number){this.universe=v;}
    constructor(){
        this.undo_log=new undo_log.InferCtxtUndoLogs<string>();
        this.float_origin_origin_storage.push([0n,null]);
        this.float_origin_origin_storage.push([3n,5]);
    }
}
export class Env implements InferCtxt<string> {
    readonly inner=new Store();
    readonly universe=this.inner;
    readonly tcx=new Context();
    readonly lexical_region_resolutions=this;
    borrow(){return this;}
    as_ref(){return this;}
    expect(){return this;}
    resolve_region(_tcx:I,r:Region<string>){return r;}
    shallow_resolve(v:Ty<string>){return v;}
    shallow_resolve_const(v:Const<string>){return v;}
    deeply_resolve_ignoring_regions<T extends TypeFoldable<I,T>>(value:T):T{
        this.inner.out.push("resolve");
        if(!value.has_non_region_infer())return value;
        return value.fold_with(DeepResolverIgnoringRegions.new<void,string>(this));
    }
    next_ty_var_with_origin(v:TypeVariableOrigin){this.inner.out.push(own.get(v)??"missing");return new Variable(InferTy.TyVar,11);}
    next_float_var(span:bigint,id:number|null){this.inner.out.push("float "+span+" "+id);return new Variable(InferTy.FloatVar,12);}
    next_int_var(){this.inner.out.push("int");return new Variable(InferTy.IntVar,13);}
    next_region_var(r:RegionVariableOrigin<string>){this.inner.out.push(own.get(r)??"missing");return new Life(14);}
    lastOrigin?:ConstVariableOrigin;
    next_const_var_with_origin(v:ConstVariableOrigin){
        this.lastOrigin=v;
        this.inner.out.push(own.get(v)??"const 0");
        return new Constant(15);
    }
}
export function verifyProbes(){
    const env=new Env(),store=env.inner,view=impl<string>(env),from=undo_log.impl_from<string>();
    const original=new Variable(InferTy.TyVar,0);
    let mode=0;
    function run():Result<Batch,string>{
        if(!view.in_snapshot()||view.num_open_snapshots()!==1)throw Error("not in probe");
        if(mode!==3){
            store.count++;
            store.undo_log.push(addVar,from.RegionConstraintCollector);
            store.unified=true;
            store.set(123);
        }
        if(mode===1)return Err("錯誤");
        return Ok(new Batch([original,new Variable(InferTy.TyVar,1),new Variable(InferTy.FloatVar,1),
            new Variable(InferTy.IntVar,1)],new Constant(1),new Life(1)));
    }
    for(mode=0;mode<4;mode++){
        store.out.length=0;
        store.known=mode===2;
        const v=fudge.fudge_inference_if_ok<string,Batch,string>(env,run);
        if(mode===1){
            if(v.ok||v.error!=="錯誤"||store.out.join(",")!=="pop,done")throw Error("early return");
        }else{
            if(!v.ok||!(v.value instanceof Batch)||v.value.types[0]!==original)throw Error("old variable");
            const expected=mode===3?"resolve,done":"resolve,pop,done,ty 2,float 3 5,int,const "+(store.known?0:4)+",region";
            if(store.out.join(",")!==expected)throw Error(store.out.join(","));
        }
        if(store.count!==1||store.unified||store.universe!==0||view.in_snapshot())throw Error("rollback");
    }
    function save(s:CombinedSnapshot<string>):Result<number,string>{
        store.occupied=true;
        store.undo_log.push(Tag.pair("OpaqueTypes",{def_id:2,args:{rust_type:"GenericArgs" as const,value:"🔑"},debug(){return "2 🔑";}},null),direct);
        store.undo_log.push({rust_type:"region_constraints::UndoLog",value:"AddConstraint"},from.RegionConstraintCollector);
        if(!view.opaque_types_added_in_snapshot(s)||!view.region_constraints_added_in_snapshot(s))throw Error("missing change");
        return mode===1?Ok(1):Err("rollback");
    }
    for(mode=0;mode<2;mode++){
        const result=view.commit_if_ok(save);
        if(result.ok!==store.occupied||store.undo_log.logs.len()||store.undo_log.num_open_snapshots)throw Error("commit");
    }
    return env;
}
if(import.meta.main)verifyProbes();

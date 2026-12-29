import {Context} from "../output/rustc_middle/src/ty/visit";
import {type Kind,Unit,ty,TyCtxt,TypeVisitor,TypeFlags,AliasTyKind,Tag,RegionKind as R,BoundVarIndexKind as B} from "../output/rustc_middle/src/ty/visit.bound";
import {type TypeFolder,type FallibleTypeFolder} from "../output/rustc_type_ir/src/fold.folder";
import {type Result,Ok} from "../src/compat";

type I=TyCtxt<void>;
type V=TypeVisitor<I>;
type Region=ty.Region<void>;
class Cx extends Context<void>{
    calls=0;
    expand_free_alias_tys<T>(value:T){this.calls++;return value}
}
class Key<const T,const P,Idx>{
    constructor(readonly tag:T,readonly index:P,readonly debruijn:Idx,readonly br:{kind:ty.BoundRegionKind<void>},readonly guar:null){}
}
class AliasKind<const T,A>{constructor(readonly tag:T,readonly alias:A){}}
class TypePayload<T>{constructor(readonly kind:T){}}
class Payload<T>{constructor(readonly kind:T){}}
class Name<const T,N>{constructor(readonly tag:T,readonly name:N,readonly def_id:null){}}
class Alias{constructor(readonly tag:AliasTyKind,readonly def_id:bigint){}}
class Reg {
    constructor(readonly k:Kind){}
    kind(){return this.k}
}
function bound(depth:number,name:string){
    const d=ty.INNERMOST();d.shift_in(depth);
    return new Reg(new Key(R.ReBound,B.Bound,d,new Payload(new Name("NamedForPrinting",name,null)),null))
}
class Sample {
    constructor(readonly regions:Region[],readonly alias:AliasTyKind|null=null){this.k=alias===null?new AliasKind(Tag.Tuple,null):new AliasKind(Tag.Alias,new TypePayload(new Alias(alias,11n)))}
    readonly k:ReturnType<I["Ty"]["kind"]>;
    kind():ReturnType<I["Ty"]["kind"]>{
        return this.k
    }
    flags(){return this}
    intersects(f:TypeFlags){return this.has_type_flags(f)}
    has_type_flags(f:number){return this.regions.length>0&&(f&TypeFlags.HAS_FREE_REGIONS)!==0}
    has_non_region_infer(){return false}
    has_infer(){return false}
    clone(){return this}
    visit_with(v:V){return v.visit_ty(this)}
    super_visit_with(v:V){
        if(v instanceof Unit){for(const r of this.regions)v.visit_region(r);return}
        for(const r of this.regions)if(v.visit_region(r))return true as const;
    }
    fold_with(f:TypeFolder<I>):I["Ty"]{return f.fold_ty(this)}
    super_fold_with(f:TypeFolder<I>){return new Sample(this.regions.map(r=>f.fold_region(r)),this.alias)}
    try_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<I["Ty"],E>{return f.try_fold_ty(this)}
    try_super_fold_with<E>(f:FallibleTypeFolder<I,E>):Result<I["Ty"],E>{
        const rs:Region[]=[];
        for(const r of this.regions){
            const t=f.try_fold_region(r);
            if(!t.ok)return t;
            rs.push(t.value)
        }
        return Ok(new Sample(rs,this.alias));
    }
}
class Bound {
    constructor(readonly value:Sample){}
    visit_with(v:V){return v.visit_binder(this)}
    super_visit_with(v:V){return this.value.visit_with(v)}
    skip_binder(){return this.value}
}
const cx=new Cx();
const a=bound(0,"'久🦀"),b=bound(1,"'外"),c=new Reg(new Key(R.ReBound,B.Canonical,null,new Payload(new Name("Anon","",null)),null));
const test=new Bound(new Sample([a,b,c,new Reg(new Key(R.ReStatic,null,null,new Payload(new Name("Anon","",null)),null)),bound(0,"'久🦀")]));
cx.for_each_free_region(test,r=>console.log(r.kind().tag));
let count=0;
console.log(cx.all_free_regions_meet(test,_=>++count!==2),count);
count=0;
console.log(cx.any_free_region_meets(test,_=>++count===1),count);
const output=cx.collect_referenced_late_bound_regions(test);
console.log(output.len());
console.log(JSON.stringify([...output]));
for(const item of [test,new Bound(new Sample([a],AliasTyKind.Projection)),new Bound(new Sample([a],AliasTyKind.Opaque))]){
    console.log(cx.collect_constrained_late_bound_regions(item).len(),cx.collect_referenced_late_bound_regions(item).len());
}
try{cx.collect_constrained_late_bound_regions(new Bound(new Sample([a],AliasTyKind.Free)))}catch(e){console.log(String(e))}
console.log(cx.calls);

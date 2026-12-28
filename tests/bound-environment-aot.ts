import {impl} from "../output/rustc_infer/src/infer/outlives/env";
import {ty,Clauses,OutlivesBound} from "../output/rustc_infer/src/infer/outlives/mod.api";
class R extends ty.Region<void>{
    constructor(public readonly name:string, private tag:ReturnType<ty.Region<void>["kind"]>["tag"]){super()}
    kind(){return {tag:this.tag}}
    is_param(){return this.tag==="ReEarlyParam"||this.tag==="ReLateParam"}
    is_free(){return this.is_param()||this.tag==="ReStatic"}
}
const a=new R("a","ReEarlyParam"),b=new R("b","ReLateParam"),d=new R("d","ReEarlyParam"),v=new R("v","ReVar"),e=new R("e","ReError"),re_static=new R("🌈","ReStatic")
class Clause implements ty.Clause<void>{
    constructor(private data:[R,R]|null,private skip=false){}
    as_region_outlives_clause(){return this.skip?null:this}
    no_bound_vars(){return this.data}
}
class Env implements ty.ParamEnv<void>{
    caller_bounds(){return this}
    non_trait_clauses(){return this}
    iter(){return new Clauses<ty.Clause<void>>([new Clause([b,a]),new Clause([a,b],true),new Clause(null)])}
}
const args=new ty.GenericArgs()
const extra:OutlivesBound<void>[]=[
    {tag:"RegionSubRegion",r_a:b,r_b:d},
    {tag:"RegionSubRegion",r_a:d,r_b:e},
    {tag:"RegionSubRegion",r_a:v,r_b:a},
    {tag:"RegionSubAlias",r_a:a,alias_b:{kind:{tag:"Opaque",def_id:{krate:1,index:2}},args}},
    {tag:"RegionSubAlias",r_a:a,alias_b:{kind:{tag:"Opaque",def_id:{krate:1,index:2}},args}},
    {tag:"RegionSubAlias",r_a:a,alias_b:{kind:{tag:"Opaque",def_id:{krate:1,index:2}},args:new ty.GenericArgs()}},
    {tag:"RegionSubAlias",r_a:a,alias_b:{kind:{tag:"Projection",def_id:{krate:1,index:2}},args}},
    {tag:"RegionSubParam",r_a:d,param_b:{index:0,name:"A🐙"}},
    {tag:"RegionSubParam",r_a:d,param_b:{index:0,name:"A🐙"}},
]
const f=impl<void>(),cx={lifetimes:{re_static}},env=f.from_normalized_bounds(new Env(),[],extra,new Set());
const map=f.free_region_map(env)
console.log(map.sub_free_regions(cx,a,d),map.sub_free_regions(cx,b,a),Array.from(map.elements()).length,map.lub_param_regions(cx,a,b)===b)
console.log(f.region_bound_pairs(env).len(),f.higher_ranked_assumptions(env).size,f.known_type_outlives(env).length)

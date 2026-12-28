import {push_outlives_components,declared_bounds_from_definition,type Component} from "../output/rustc_type_ir/src/outlives";
import {ty,smallvec,type Kind,type Args} from "../output/rustc_type_ir/src/outlives.types";
import type {TypeVisitor} from "../output/rustc_type_ir/src/visit.visitor";
import {Unnormalized} from "../output/rustc_type_ir/src/unnormalized.constructors";
import {MapFilters} from "../src/collection-filter-pair";

class Lt {
    constructor(readonly index:number){}
    kind(){return {tag:0 as const,node:this.index}}
    is_bound(){return false}
}
class Clause {
    constructor(readonly index:number){}
    as_type_outlives_clause(){return this.index===2?null:this}
    no_bound_vars(){return this.index===3?null:{t:param,r:new Lt(this.index)}}
}
class Cx {
    declare readonly Ty:Term;
    declare readonly Region:Lt;
    declare readonly AliasTy:Alias;
    declare readonly Clauses:Term;
    declare readonly ParamTy:{index:number};
    declare readonly DefId:{index:number};
    declare readonly ErrorGuaranteed:object;
    pulls=0;
    opt_alias_variances(){return {get(i:number){return i===1?ty.Bivariant:null}}}
    item_self_bounds(id:{index:number}){
        let n=id.index;
        return {iter_instantiated(cx:Cx){
            return new MapFilters({next(){
                cx.pulls++;
                return n===5?null:Unnormalized.new<Cx,Clause>(new Clause(n++));
            }});
        }};
    }
}
class Term {
    children:Term[]=[];
    constructor(readonly k:Kind<Cx>){}
    kind(){return this.k}
    visit_with(v:TypeVisitor<Cx>){v.visit_ty(this)}
    super_visit_with(v:TypeVisitor<Cx>){
        for(const child of this.children)child.visit_with(v);
        v.visit_region(new Lt(99));
    }
}
class Child {
    constructor(readonly value:Term){}
    kind(){return {tag:ty.GenericArgKind.Type}}
    visit_with(v:TypeVisitor<Cx>){this.value.visit_with(v)}
}
const param=new Term({tag:ty.Param,p:{index:7}});
const infer=new Term({tag:ty.Infer,infer_ty:{index:8}});
const pair=new Term({tag:ty.Tuple});
const plain=new Term({tag:ty.Placeholder,p:{name:"🦀"}});
const args:Args<Cx>={
    iter(){return [new Child(param),new Child(infer)]},
    as_closure(){return this},
    as_coroutine_closure(){return this},
    as_coroutine(){return this},
    tupled_upvars_ty(){return param},
    resume_ty(){return infer},
} as Args<Cx>&{tupled_upvars_ty():Term;resume_ty():Term};
class Alias {
    readonly kind={tag:ty.AliasTyKind.Free,def_id:{into(){return {index:1}}}};
    readonly args=args;
    constructor(private readonly escaping:boolean){}
    has_escaping_bound_vars(){return this.escaping}
}
const alias=new Alias(true);
const escaped=new Term({tag:ty.Alias,is_rigid:0,alias_ty:alias});
const closure=new Term({tag:ty.Coroutine,args});
const fnDef=new Term({tag:ty.FnDef,args:{no_bound_vars(){return {unwrap(){return args}}}}});
const stable=new Term({tag:ty.Alias,is_rigid:1,alias_ty:new Alias(false)});
pair.children=[closure,escaped,param,infer,pair,plain,fnDef,stable,new Term({tag:ty.Closure,args}),new Term({tag:ty.CoroutineClosure,args})];
const cx=new Cx(),out=smallvec<Component<Cx>>();
push_outlives_components(cx,pair,out);
for(const c of out.data)console.log(c.tag,c.tag==="EscapingAlias"?c.escapingAlias.length:0);
const list=declared_bounds_from_definition(cx,alias);
console.log(cx.pulls);
for(const region of list)console.log(region.kind().tag,cx.pulls);
console.log(cx.pulls);

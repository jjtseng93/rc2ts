import {insert_outlives_clause as insert,RequiredClauses} from "../output/rustc_hir_analysis/src/outlives/utils";
import {GenericArgKind as G,type GenericArg,type TyCtxt} from "../output/rustc_hir_analysis/src/outlives/utils.types";
import {ty,type Kind,type TypeVisitor} from "../output/rustc_type_ir/src/outlives.types";
type Cx=TyCtxt<unknown>;
class Packed {
    constructor(readonly variant:ReturnType<GenericArg<unknown>["kind"]>){}
    kind(){return this.variant}
}
class Handle<K> {
    constructor(readonly k:K){}
    kind(){return this.k}
}
class Lt extends Handle<{tag:0|1|3,node:number}> {
    constructor(readonly index:number,readonly tag:0|1|3=0){super({tag,node:index})}
    is_bound(){return this.tag===1}
    debug(){return "🦀"+this.index}
    readonly packed=new Packed({tag:G.Lifetime,r:this});
    into(){return this.packed}
}
class TypeHandle extends Handle<Kind<Cx>> {
    children:TypeHandle[]=[];
    regions:Lt[]=[];
    readonly packed=new Packed({tag:G.Type,ty:this});
    into(){return this.packed}
    visit_with(v:TypeVisitor<Cx>){v.visit_ty(this)}
    super_visit_with(v:TypeVisitor<Cx>){
        for(const r of this.regions)v.visit_region(r);
        for(const t of this.children)t.visit_with(v);
    }
}
class Context {
    declare readonly Ty:TypeHandle;
    declare readonly Clauses:TypeHandle;
    declare readonly DefId:object;
    declare readonly ErrorGuaranteed:object;
    declare readonly Region:Lt;
    declare readonly ParamTy:Cx["ParamTy"];
    declare readonly AliasTy:Cx["AliasTy"];
    opt_alias_variances(){return null}
    item_self_bounds():never{throw Error("unexpected query")}
}
const target=new Lt(7),source=new Lt(8),other=new Lt(9),ignored=new Lt(11,3);
const cx:Cx=new Context(),required:RequiredClauses<unknown>=RequiredClauses.default();
const param=new TypeHandle({tag:ty.Param,p:{to_ty(){return param}}});
class Child {
  constructor(readonly value:TypeHandle){}
  kind(){return {tag:ty.GenericArgKind.Type}}
  visit_with(v:TypeVisitor<Cx>){this.value.visit_with(v)}
}
const args={
    iter(){return [new Child(param)]},
    as_coroutine(){return this},
    as_closure(){return this},
    as_coroutine_closure(){return this},
    resume_ty(){return param},
    tupled_upvars_ty(){return param}};
const fun=new TypeHandle({tag:ty.FnDef,args:{no_bound_vars(){return {unwrap(){return args}}}}});
const closure=new TypeHandle({tag:ty.Closure,args});
const alias=new TypeHandle({tag:ty.Alias,is_rigid:0,alias_ty:{
    args,kind:{tag:ty.AliasTyKind.Free,def_id:{into(){return {index:3}}}},
    has_escaping_bound_vars(){return false},
    to_ty(_cx,rigid){if(rigid!==0)throw Error("expected rigid");return alias}
}});
const tuple=new TypeHandle({tag:ty.Tuple});
tuple.regions=[source,ignored,new Lt(17,1)];tuple.children=[param,alias,closure,fun];
insert(cx,tuple.into(),target,1n,required);
insert(cx,source.into(),other,3n,required);
insert(cx,tuple.into(),ignored,5n,required);
insert(cx,tuple.into(),target,7n,required);
for(const entry of required.iter())console.log(entry.key.arg.kind().tag,entry.key.second.debug(),entry.value);

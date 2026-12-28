import {determine_parameters_to_be_inferred,type VarianceTerm} from "../output/rustc_hir_analysis/src/variance/terms";
import {add_constraints_from_crate} from "../output/rustc_hir_analysis/src/variance/constraints";
import {solve_constraints} from "../output/rustc_hir_analysis/src/variance/solve";
import type {TyCtxt,Ty,Region} from "../output/rustc_hir_analysis/src/variance/@constraints";
import {Variance as V} from "../output/rustc_type_ir/src/lib.Variance";

function local(index:number){
  return {index,krate:0,local_def_index:index,to_def_id(){return {index,krate:0};}};
}
class Type implements Ty {
  constructor(private value:ReturnType<Ty["kind"]>){}
  kind(){return this.value;}
  display(){return this.value.tag;}
}
class Early implements Region{
  kind():ReturnType<Region["kind"]>{return {tag: "ReEarlyParam",ReEarlyParam:{index:1}};}
  debug(){return "'a";}
}
const param=(index:number)=>new Type({tag: "Param",Param:{index}});
const inputs=[param(0)];
const output=new Type({tag: "Ref",Ref:new Early(),Ref1:param(2),Ref2:"Mut"});
const signature={inputs(){return inputs;},output(){return output;}};
const binder={skip_binder(){return signature;}};
const fn=new Type({tag: "FnDef",FnDef:local(1),FnDef1:[]});
const owners=[local(1)];
const lang={phantom_data(){return null;},unsafe_cell_type(){return null;},covariant_unsafe_cell_type(){return null;}};
const arena={
  alloc(term:VarianceTerm){return term;},
  alloc_slice(values:readonly V[]){const result:V[]=[];for(const v of values)result.push(v);return result;}
};
const own_params=[0,1,2].map(index=>({index,kind:index===1?"Lifetime" as const:"Type" as const}));
class Context implements TyCtxt {
  readonly arena=arena;
  lang_items(){return lang;}
  hir_crate_items(){return {definitions(){return owners;}};}
  def_kind(){return "Fn" as const;}
  adt_def(){return {variants(){return [];}};}
  generics_of(){return {parent:null,own_params,count(){return own_params.length;},is_empty(){return !own_params.length;}};}
  type_of(){return {instantiate_identity(){return {skip_norm_wip(){return fn;}};}};}
  fn_sig(){return {instantiate_identity(){return {skip_norm_wip(){return binder;}};}};}
  def_path_str(){return "測試🙂";}
  def_span(){return {lo:8};}
  variances_of(){return [];}
  expand_free_alias_tys(ty:Ty){return ty;}
}
export function verify(){
  const terms=determine_parameters_to_be_inferred(new Context(),arena);
  const built=add_constraints_from_crate(terms);
  if(built.constraints.length!==3)throw Error("missing constraints");

  const {variances}=solve_constraints(built);
  const actual=variances.get(local(1).to_def_id());
  if(!Bun.deepEquals(actual,[V.Contravariant,V.Covariant,V.Invariant]))throw Error("wrong inferred variance");
}
if(import.meta.main)verify();

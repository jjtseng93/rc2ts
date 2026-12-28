import {determine_parameters_to_be_inferred,type VarianceTerm} from "../output/rustc_hir_analysis/src/variance/terms";
import {solve_constraints} from "../output/rustc_hir_analysis/src/variance/solve";
import type {TyCtxt,Constraint} from "../output/rustc_hir_analysis/src/variance/@solve";
import {Variance as V} from "../output/rustc_type_ir/src/lib.Variance";

function local(index:number){
  return {index,krate:0,local_def_index:index,to_def_id(){return {index,krate:0};}};
}
type Local=ReturnType<typeof local>;
const owners=[1,2,3,4,5].map(n=>local(n));

const language={
  phantom_data(){return {as_local(){return owners[0];},expect_local(){return owners[0];}};},
  unsafe_cell_type(){return null;},
  covariant_unsafe_cell_type(){return null;}
};
class Kind{
  constructor(private id:number){}
  instantiate_identity(){return this;}
  skip_norm_wip(){return this;}
  kind(){return {tag:this.id===5?"FnDef" as const:"Adt" as const};}
}
const arena={
  alloc(term:VarianceTerm){return term;},
  alloc_slice(values:readonly V[]){const array:V[]=[];for(const value of values)array.push(value);return array;}
};
class QueryContext implements TyCtxt {
  readonly arena=arena;
  lang_items(){return language;}
  hir_crate_items(){return {definitions(){return owners;}};}
  def_kind(id:{local_def_index:number}){return id.local_def_index===5?"Fn" as const:"Struct" as const;}
  adt_def(){return {variants(){return [];}};}
  generics_of(id:{local_def_index:number}|{index:number}){
    const n="index" in id?id.index:id.local_def_index;
    const parent=n===4?local(6):null;
    const own_params=[{index:n===4?1:0,kind:n===6?"Const" as const:"Type" as const}];
    return {parent,own_params,count(){return n===4?2:1;}};
  }
  type_of(id:{local_def_index:number}){return new Kind(id.local_def_index);}
};
const terms_cx=determine_parameters_to_be_inferred(new QueryContext(),arena);
const constraints:Constraint[]=[
  {inferred:0,variance:{ConstantTerm:V.Invariant}},
  {inferred:1,variance:{TransformTerm:[{ConstantTerm:V.Contravariant},{InferredTerm:2}]}},
  {inferred:2,variance:{ConstantTerm:V.Covariant}},
];
const {variances}=solve_constraints({terms_cx,constraints});
function check(id:number,expected:V[]){
  const result=variances.get(local(id).to_def_id());
  if(!Bun.deepEquals(result,expected))throw Error("wrong solution");
}
check(1,[V.Covariant]);
check(2,[V.Contravariant]);
check(3,[V.Covariant]);
check(4,[V.Invariant,V.Bivariant]);
check(5,[V.Invariant]);

import {provide} from "../output/rustc_traits/src/lib";
import type {Providers} from "../output/rustc_middle/src/queries.rustc_traits";
import {testCandidate,type Ctx as Codegen} from "./candidate-selection-aot";
import {testWitness,type Ctx as Witness} from "./coroutine-witness-aot";

type Ctx=Codegen&Witness;
function prior():never{throw Error("stale provider")}
const p:Providers<Ctx>&{other:string}={
    other:"保留🦀",
    try_normalize_generic_arg_after_erasing_regions:prior,
};
provide<Ctx>(p);
const first=Object.keys(p).join(",");
const keys=[
    "other","try_normalize_generic_arg_after_erasing_regions","dropck_outlives","adt_dtorck_constraint","evaluate_obligation","implied_outlives_bounds",
    "normalize_canonicalized_projection","normalize_canonicalized_free_alias","normalize_canonicalized_inherent_projection",
    "type_op_ascribe_user_type","type_op_prove_predicate",
    "type_op_normalize_ty","type_op_normalize_clause","type_op_normalize_fn_sig","type_op_normalize_poly_fn_sig",
    "codegen_select_candidate","coroutine_hidden_types",
];
if(p.try_normalize_generic_arg_after_erasing_regions===prior||first!==keys.join(",")||p.other!=="保留🦀")throw Error("registration "+first);
provide<Ctx>(p);
if(Object.keys(p).join(",")!==first||!p.codegen_select_candidate||!p.coroutine_hidden_types)throw Error("missing providers");
const src=testCandidate(p.codegen_select_candidate);
const n=testWitness(p.coroutine_hidden_types);
console.log(p.other,keys.length-1,src,n);

import type {Variant} from "../src/compat";
import {Alias,type AliasTy,type ProjectionAliasTy} from "../output/rustc_type_ir/src/ty/alias";
import {PatternKind} from "../output/rustc_type_ir/src/pattern";
import {ProbeKind,ProbeStep,type Probe,type State} from "../output/rustc_type_ir/src/solve/inspect";
import type {Const} from "../output/rustc_type_ir/src/@pattern";
import type {Certainty,GoalSource,QueryResult} from "../output/rustc_type_ir/src/solve/@inspect";

type Model={PatList:string[];GenericArgs:number[];GenericArg:number;Predicate:string;Probe:number};
const pattern=new PatternKind<Model>(),kind=new ProbeKind<Model>(),step=new ProbeStep<Model>();
const start={} as Const<Model>,end={} as Const<Model>;
const range=pattern.Range({start,end}),list=pattern.Or(["🍊","松"]);
const patterns:Variant<PatternKind<Model>>[]=[range,list,pattern.NotNull];
console.log(range.v0.start===start,range.v0.end===end,list.v1.join(""),patterns[2]);

const state:State<Model,string>={data:"📚",var_values:[12,13]};
const result={} as QueryResult<Model>,certainty={} as Certainty;
const response=step.MakeCanonicalResponse({shallow_certainty:certainty});
const candidate=kind.TraitCandidate({source:{} as Parameters<typeof kind.TraitCandidate>[0]["source"],result});
const probe:Probe<Model>={kind:candidate,steps:[response],final_state:{} as Probe<Model>["final_state"]};
const nested=step.NestedProbe(probe);
const add=step.AddGoal(1 as GoalSource,{} as Parameters<typeof step.AddGoal>[1]);
console.log(state.data,state.var_values[1],nested.v1.steps[0]===response,response.v3.shallow_certainty===certainty);
console.log(candidate.v2.result===result,kind.Root({result}).v0.result===result,add.v0[0],kind.UnsizeAssembly);

type AliasModel={GenericArgs:string[];TraitAssocTyId:number;InherentAssocTyId:bigint;OpaqueTyId:number;FreeTyAliasId:number};
const alias={kind:17,args:["🍂"]} as ProjectionAliasTy<AliasModel>;
const ty={kind:{}} as AliasTy<AliasModel>;
console.log(Alias.kind(alias,{} as AliasModel),alias.args[0],Alias.kind(ty,{} as AliasModel)===ty.kind);

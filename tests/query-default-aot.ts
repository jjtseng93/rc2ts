import {QueryTypeOp} from "../output/rustc_trait_selection/src/traits/query/type_op/outlives";
import {TyKind as K,InferTy,kind,type Kind,type Ty} from "../output/rustc_trait_selection/src/traits/query/dropck_outlives.ty";
import type * as api from "../output/rustc_trait_selection/src/traits/query/type_op/outlives.imports";

type C="arena";
type Key=api.ParamEnvAnd<C,api.DropckOutlives<C>>;
const env={} as Key["param_env"];
const input={query:"測試"} as unknown as api.CanonicalQueryInput<C,Key>;
const answer={result:"🦀"} as unknown as api.CanonicalQueryResponse<C,api.DropckOutlivesResult<C>>;
const db={dropck_outlives(key: typeof input){
  if(key!==input)throw Error("canonical input");
  return {ok:true,value:answer} as const;
}} as api.TyCtxt<C>;
const query=QueryTypeOp<C>();
class Type implements Ty<C>{
  readonly node:Kind<C>;
  constructor(k:Kind<C>){
    this.node=kind(k);
  }
  kind(){return this.node;}
}
const yes=new Type({tag:K.Bool}),no=new Type({tag:K.Alias}),view=new Type({tag:K.View});
function quick(dropped_ty:Ty<C>){
  return query.try_fast_path({tcx:db},{param_env:env,value:{dropped_ty}});
}
const a=quick(yes),b=quick(yes);
if(!a||!b||a===b||a.kinds===b.kinds||a.overflows===b.overflows||a.overflows.length||b.kinds.length)throw Error("fresh defaults");
let count=0;
function check(kind:Kind<C>,expected:boolean){
  if((quick(new Type(kind))!==null)!==expected)throw Error("wrong classification "+kind.tag);
  count++;
}
for(const tag of [K.Bool,K.Char,K.Int,K.Uint,K.Float,K.Foreign,K.Str,K.RawPtr,K.Ref,K.FnDef,K.FnPtr,K.CoroutineWitness,K.Never,K.Error] as const)check({tag},true);
for(const tag of [K.Dynamic,K.Param,K.Coroutine,K.Bound,K.Alias,K.Placeholder,K.UnsafeBinder] as const)check({tag},false);
for(const tag of [InferTy.FreshTy,InferTy.FreshFloatTy,InferTy.TyVar,InferTy.IntVar,InferTy.FloatVar,InferTy.FreshIntTy]){
  check({tag:K.Infer,data:{tag}},tag===InferTy.FreshIntTy||tag===InferTy.FreshFloatTy);
}
check({tag:K.Pat,ty:yes},true);
check({tag:K.Slice,ty:no},false);
check({tag:K.Tuple,tys:[yes,no,view]},false);
check({tag:K.Tuple,tys:[]},true);
check({tag:K.Tuple,tys:[yes,yes]},true);
check({tag:K.Closure,args:{as_closure(){return {tupled_upvars_ty(){return yes;}};}}},true);
check({tag:K.CoroutineClosure,args:{as_coroutine_closure(){return {tupled_upvars_ty(){return no;}};}}},false);
for(const length of [0n,1n,null])check({tag:K.Array,ty:length===0n?view:no,size:{try_to_target_usize(tcx){
  if(tcx!==db)throw Error("wrong tcx");
  return length;
}}},length===0n);
for(const drop of [true,false])check({tag:K.Adt,def:{is_manually_drop(){return drop;}}},drop);
let rejected=false;
try{quick(view);}catch{rejected=true;}
if(!rejected)throw Error("unimplemented");
const result=query.perform_query(db,input);
if(!result.ok||result.value!==answer)throw Error("canonical response");
console.log(count);

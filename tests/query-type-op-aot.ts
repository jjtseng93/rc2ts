import {QueryTypeOp, Ty, Clause, FnSig, PolyFnSig, PolyTypeOutlivesClause, type Normalize} from "../output/rustc_trait_selection/src/traits/query/type_op/normalize";
import type * as ty from "../output/rustc_trait_selection/src/traits/query/type_op/normalize.imports";

type C="arena";
type Canonical<T> = ty.CanonicalQueryInput<C,ty.ParamEnvAnd<C,Normalize<C,T>>>;
type Answer<T> = ty.CanonicalQueryResponse<C,T>;
function query<T>(){return {origin:"內聯📋"} as unknown as Canonical<T>;}
function answer<T>(){return {value:"🦀"} as unknown as Answer<T>;}
const a=query<ty.Ty<C>>(),b=query<ty.Clause<C>>(),c=query<ty.PolyFnSig<C>>(),d=query<ty.FnSig<C>>();
const ra=answer<ty.Ty<C>>(),rb=answer<ty.Clause<C>>(),rc=answer<ty.PolyFnSig<C>>(),rd={error:"unresolved"} as unknown as ty.NoSolution;
class Database implements ty.TyCtxt<C>{
  trace="";
  type_op_normalize_ty(input:typeof a){
    if(input!==a)throw Error("Ty key");
    this.trace+="t";
    return {ok:true,value:ra} as const;
  }
  type_op_normalize_clause(input:typeof b){
    if(input!==b)throw Error("Clause key");
    this.trace+="c";
    return {ok:true,value:rb} as const;
  }
  type_op_normalize_poly_fn_sig(input:typeof c){
    if(input!==c)throw Error("PolyFnSig key");
    this.trace+="p";
    return {ok:true,value:rc} as const;
  }
  type_op_normalize_fn_sig(input:typeof d){
    if(input!==d)throw Error("FnSig key");
    this.trace+="f";
    return {ok:false,error:rd} as const;
  }
}
class Value{
  trace="";
  constructor(private alias:boolean){}
  skip_normalization(){this.trace+="s";return this;}
  has_aliases(){this.trace+="h";return this.alias;}
}
class Infer implements ty.InferCtxt<C>{
  count=0;
  deeply_resolve_ignoring_regions<T extends ty.TypeVisitableExt>(value:T):T{this.count++;return value;}
}
const db=new Database(),inference=new Infer();
const tyOp=QueryTypeOp<C,ty.Ty<C>>(new Ty<C>());
function fast(alias:boolean){
  const value=new Value(alias);
  const input={param_env:{},value:{value}} as unknown as ty.ParamEnvAnd<C,Normalize<C,ty.Ty<C>>>;
  const result=tyOp.try_fast_path(inference,input);
  if(value.trace!=="sh"||result!==((alias?null:value) as unknown))throw Error("fast path");
}
fast(false);fast(true);
if(inference.count!==1||db.trace!=="")throw Error("unexpected work");
const x=tyOp.perform_query(db,a);
const y=QueryTypeOp<C,ty.Clause<C>>(new Clause<C>()).perform_query(db,b);
const z=QueryTypeOp<C,ty.PolyFnSig<C>>(new PolyFnSig<C>()).perform_query(db,c);
const w=QueryTypeOp<C,ty.FnSig<C>>(new FnSig<C>()).perform_query(db,d);
if(!x.ok||x.value!==ra||!y.ok||y.value!==rb||!z.ok||z.value!==rc||w.ok||w.error!==rd)throw Error("response");
let rejected=false;
try{
  QueryTypeOp<C,ty.PolyTypeOutlivesClause<C>>(new PolyTypeOutlivesClause<C>()).perform_query(db,query<ty.PolyTypeOutlivesClause<C>>());
}catch{rejected=true;}
if(!rejected||String(db.trace)!=="tcpf")throw Error("dispatch");
console.log(db.trace,inference.count);
// A downstream receiver is passed through unchanged.
const extra=query<Value>(),answerExtra=answer<Value>();
class Local{
  type_op_method(_tcx:ty.TyCtxt<C>,query:typeof extra){
    if(this!==local||query!==extra)throw Error("wrong input");
    return {ok:true,value:answerExtra} as const;
  }
}
const local=new Local();
const check=QueryTypeOp<C,Value>(local).perform_query(db,extra);
if(!check.ok||check.value!==answerExtra||String(db.trace)!=="tcpf")throw Error("external implementation");

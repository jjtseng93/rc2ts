import {ProjectionCacheKey,ProjectionCacheStorage,ProjectionCacheEntry,impl,with_log,reverse,type NormalizedTerm} from "../output/rustc_infer/src/traits/project";
import {OpaqueTypeStorage,impl as opaque} from "../output/rustc_infer/src/infer/opaque_types/table";
import type {InferCtxtInner} from "../output/rustc_infer/src/infer/snapshot/@undo_log";
import {Vec} from "../src/snapshot";
import {InferCtxtUndoLogs,impl_from,impl as logView,rollback_to,commit} from "../output/rustc_infer/src/infer/snapshot/undo_log";
import {EvaluationResult as E} from "../output/rustc_middle/src/traits/select";
import {PredicateObligations} from "../src/snapshot";
class Context {
  undo:object[]=[];
  reverse(value:object){this.undo.push(value);}
  unwrap(){return this;}
  unification_table=this;
  completed=0;
  finalize_rollback(){this.completed++;}
}
export function verify(){
  const logs=new InferCtxtUndoLogs<string>();
  const storage=new ProjectionCacheStorage<string>(),cache=impl(with_log(storage,logs));
  const args={rust_type:"GenericArgs" as const,value:"🐧"};
  const bounds={caller_bounds:{rust_type:"Clauses" as const,value:"ctx"}};
  const key=(i:number)=>ProjectionCacheKey.new<string>({args,kind:{tag:"ProjectionTy",def_id:{krate:8,index:i}},_use_alias_new_instead:undefined},bounds);
  const a=key(0),b=key(1),c=key(2);
  const term:NormalizedTerm<string>={value:{rust_type:"Term",value:"字"},obligations:PredicateObligations.new()};
  term.obligations.push({rust_type:"PredicateObligation",value:"α"});
  if(!cache.try_start(a).ok||cache.try_start(key(0)).ok)throw Error("try_start");
  const state=new Context();
  const viewTable=opaque(new OpaqueTypeStorage<string>()),table=viewTable.with_log(logs);
  const ctx:InferCtxtInner<string>={
    undo_log:logs,projection_cache:{reverse(event){reverse(storage,event)}},
    opaque_type_storage:viewTable,
    type_variable_storage:state,region_constraint_storage:state,
    int_unification_storage:state,const_unification_storage:state,float_unification_storage:state,
    type_outlives_constraints:Vec.new(),hir_typeck_potentially_region_dependent_goals:Vec.new(),region_assumptions:Vec.new()
  };
  const view=logView(logs),root=view.start_snapshot();
  cache.insert_term(a,term);
  cache.complete(a,E.EvaluatedToOkModuloRegions);
  const err=cache.try_start(a);
  if(err.ok||err.error.tag!==ProjectionCacheEntry.NormalizedTerm||err.error.ty.obligations.is_empty())throw Error("missing obligations");
  err.error.ty.obligations.clear();
  const same=cache.try_start(a);
  if(same.ok||same.error.tag!==ProjectionCacheEntry.NormalizedTerm||same.error.ty.obligations.is_empty())throw Error("shared clone");
  const child=view.start_snapshot();
  const opaqueKey={def_id:1,args,debug(){return "κ";}},hidden={span:1n,ty:{rust_type:"Ty" as const,value:"Ω"}};
  table.register(opaqueKey,hidden);
  table.add_duplicate(opaqueKey,hidden);
  logs.push({rust_type:"region_constraints::UndoLog",value:"α"},impl_from<string>().RegionConstraintCollector);
  cache.complete(a,E.EvaluatedToOk);
  const complete=cache.try_start(a);
  if(complete.ok||complete.error.tag!==ProjectionCacheEntry.NormalizedTerm||!complete.error.ty.obligations.is_empty())throw Error("retained obligations");
  if(cache.is_complete(a)!==E.EvaluatedToOk)throw Error("missing result");
  cache.try_start(b);
  cache.recur(b);
  cache.insert_term(b,term);
  cache.complete(b,E.EvaluatedToOk);
  const repeated=cache.try_start(b);
  if(repeated.ok||repeated.error.tag!==ProjectionCacheEntry.Recur.tag)throw Error("lost recursion");
  commit(ctx,child);
  cache.try_start(c);
  cache.ambiguous(c);
  cache.error(c);
  rollback_to(ctx,root);
  if(!viewTable.is_empty())throw Error("missing opaque rollback");
  if(state.undo.length!==1||state.completed!==1)throw Error("incomplete mixed rollback");
  if(!cache.try_start(c).ok||cache.is_complete(a)!==null)throw Error("rollback");
  const old=cache.try_start(a);
  if(old.ok||old.error.tag!==ProjectionCacheEntry.InProgress.tag)throw Error("incorrect initial state");
  cache.clear();
  if(!cache.try_start(a).ok)throw Error("clear");
}
if(import.meta.main)verify();

import {InferCtxtUndoLogs,impl,impl_from,commit,rollback_to,type UndoLog} from "../output/rustc_infer/src/infer/snapshot/undo_log";
import type {InferCtxtInner,region_constraints,sv,traits,ty,ut,type_variable,RegionVidKey,ConstVidKey} from "../output/rustc_infer/src/infer/snapshot/@undo_log";
import {Vec,Tag,From} from "../src/snapshot";

const sample="🐾";
const labels=new Map<object,string>();
function handle<K extends string,T extends number|string>(rust_type:K,value:T){
    const x={rust_type,value};
    labels.set(x,String(value));
    return x;
}
function log<K extends {value:string|number}>(key:K){
    const x={rust_type:"sv::UndoLog" as const,value:{rust_type:"ut::Delegate" as const,value:key}};
    labels.set(x,String(key.value));
    return x;
}
class Unify<T>{
    constructor(private out:string[],private name:string){}
    reverse(x:sv.UndoLog<ut.Delegate<T>>){this.out.push(this.name+" "+labels.get(x));}
}
export function inner(out:string[]):InferCtxtInner<string>{
    const regions={
        reverse(x:region_constraints.UndoLog<string>){out.push("region "+labels.get(x));},
        unification_table:new Unify<RegionVidKey<string>>(out,"unify"),
    };
    return {
        undo_log:new InferCtxtUndoLogs<string>(),
        opaque_type_storage:{
            pop_duplicate_entry(){out.push("duplicate");},
            remove(key,idx){out.push("remove "+labels.get(key)+(idx===null?"":labels.get(idx)));},
        },
        type_variable_storage:{
            reverse(x:type_variable.UndoLog<string>){if(!(x instanceof Tag))throw Error("invalid variant");out.push(x.tag+" "+labels.get(x.data));},
            finalize_rollback(){out.push("done");},
        },
        projection_cache:{reverse(x:traits.UndoLog<string>){out.push("cache "+labels.get(x));}},
        const_unification_storage:new Unify<ConstVidKey<string>>(out,"const"),
        int_unification_storage:new Unify<ty.IntVid>(out,"int"),
        float_unification_storage:new Unify<ty.FloatVid>(out,"float"),
        region_constraint_storage:{unwrap(){return regions;}},
        type_outlives_constraints:Vec.new(),
        hir_typeck_potentially_region_dependent_goals:Vec.new(),
        region_assumptions:Vec.new(),
    };
}
export const direct=From<UndoLog<string>>()(null);
export function verify(){
    const events:string[]=[],self=inner(events),logs=self.undo_log,view=impl(logs),from=impl_from<string>();
    const first=handle("region_constraints::UndoLog",sample);
    logs.push(first,from.RegionConstraintCollector);
    logs.extend([first],from.RegionConstraintCollector);
    const root=view.start_snapshot();
    logs.push(new Tag("DuplicateOpaqueType",null,null),direct);
    const key={def_id:3,args:handle("GenericArgs",sample),debug(){return "3 "+sample;}},old={span:1n,ty:handle("Ty","!")};
    labels.set(key,sample);labels.set(old,"!");
    logs.push(Tag.pair("OpaqueTypes",key,old),direct);
    const s=view.start_snapshot();
    const second=handle("region_constraints::UndoLog","second");
    logs.extend([first,second],from.RegionConstraintCollector);
    logs.push(log(handle("TyVidEqKey",sample)),from.TypeVariablesEqRelation);
    logs.push(log(handle("TyVidSubKey",9)),from.TypeVariablesSubRelation);
    logs.push(new Tag("SubRelation",log(handle("TyVidSubKey",10)),null),from.TypeVariables);
    logs.push(log(handle("IntVid",42)),from.IntUnificationTable);
    logs.push(log(handle("FloatVid",7)),from.FloatUnificationTable);
    logs.push(log(handle("ConstVidKey",sample)),from.ConstUnificationTable);
    logs.push(log(handle("RegionVidKey",sample)),from.RegionUnificationTable);
    const purged={tag:"Purged" as const};labels.set(purged,sample);
    logs.push(purged,from.ProjectionCache);
    self.type_outlives_constraints.push(handle("TypeOutlivesConstraint",sample));
    logs.push(new Tag("PushTypeOutlivesConstraint",null,null),direct);
    self.region_assumptions.push(handle("ArgOutlivesClause",sample));
    logs.push(new Tag("PushRegionAssumption",null,null),direct);
    self.hir_typeck_potentially_region_dependent_goals.push(handle("PredicateObligation",sample));
    logs.push(new Tag("PushHirTypeckPotentiallyRegionDependentGoal",null,null),direct);
    if(view.opaque_types_in_snapshot(s)||!view.opaque_types_in_snapshot(root))throw Error("wrong suffix");
    const iter=view.region_constraints_in_snapshot(s);
    if(iter.next()!==first)throw Error("wrong region");
    const clone=iter.clone();
    if(iter.next()!==second||iter.next()!==null||clone.next()!==second)throw Error("iterator");
    const slot=view.index_mut(3);
    slot.value=from.RegionConstraintCollector.from(handle("region_constraints::UndoLog","new"));
    if(view.index(3)!==slot.value)throw Error("mutable reference");
    commit(self,s);
    rollback_to(self,root);
    if(events.join(",")!=="cache 🐾,unify 🐾,const 🐾,float 7,int 42,SubRelation 10,SubRelation 9,EqRelation 🐾,region new,region 🐾,remove 🐾!,duplicate,done")throw Error(events.join(","));
    if(logs.logs.len()||logs.num_open_snapshots||self.region_assumptions.len()||
        self.type_outlives_constraints.len()||self.hir_typeck_potentially_region_dependent_goals.len())throw Error("not empty");
    const mark=view.start_snapshot();
    logs.push(first,from.RegionConstraintCollector);
    rollback_to(self,view.start_snapshot());
    if(logs.logs.len()!==1)throw Error("parent lost");
    commit(self,mark);
    if(logs.logs.len())throw Error("commit");
}
if(import.meta.main)verify();

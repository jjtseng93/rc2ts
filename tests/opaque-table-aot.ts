import {OpaqueTypeStorage,impl as storage} from "../output/rustc_infer/src/infer/opaque_types/table";
import {impl,rollback_to,commit,impl_from} from "../output/rustc_infer/src/infer/snapshot/undo_log";
import type {OpaqueTypeKey,ProvisionalHiddenType} from "../output/rustc_infer/src/infer/snapshot/@undo_log";
import type {Iterator} from "../src/snapshot";
import {Vec} from "../src/snapshot";
import {InferCtxtUndoLogs} from "../output/rustc_infer/src/infer/snapshot/undo_log";
import type {InferCtxtInner} from "../output/rustc_infer/src/infer/snapshot/@undo_log";
class Owner{
    undo:object[]=[];
    reverse(item:object){this.undo.push(item);}
    unification_table=this;
    finals=0;
    finalize_rollback(){this.finals++;}
    unwrap(){return this;}
}

type Key=OpaqueTypeKey<string>;
type Hidden=ProvisionalHiddenType<string>;
class RecordKey implements Key{
    debug(){return "OpaqueTypeKey { def_id: "+this.def_id+", args: "+this.args.value+" }";}
    constructor(readonly def_id:number,readonly args:Key["args"]){}
}
class Mask implements Hidden{
    readonly ty:Hidden["ty"];
    constructor(readonly span:bigint,value:string){this.ty={rust_type:"Ty",value};}
}
function check(iter:Iterator<[Key,Hidden]>,keys:Key[],values:Hidden[]){
    for(let i=0;i<keys.length;i++){
        const pair=iter.next();
        if(!pair||pair[0]!==keys[i]||pair[1]!==values[i])throw Error("wrong committed entry");
    }
    if(iter.next()!==null)throw Error("unexpected entry");
}
export function verify(){
    const db=new OpaqueTypeStorage<string>(),view=storage(db);
    const state=new Owner();
    const self:InferCtxtInner<string>={
        undo_log:new InferCtxtUndoLogs<string>(),
        opaque_type_storage:view,
        type_variable_storage:state,
        const_unification_storage:state,
        int_unification_storage:state,
        float_unification_storage:state,
        region_constraint_storage:state,
        projection_cache:state,
        type_outlives_constraints:Vec.new(),
        hir_typeck_potentially_region_dependent_goals:Vec.new(),
        region_assumptions:Vec.new(),
    };
    const log=impl(self.undo_log),table=view.with_log(self.undo_log);
    if(table.deref()!==db||!view.is_empty())throw Error("storage");
    const args={rust_type:"GenericArgs" as const,value:"中文🙂"};
    const a=new RecordKey(5,args),same=new RecordKey(5,args),b=new RecordKey(5,{rust_type:"GenericArgs",value:"other"}),c=new RecordKey(8,args);
    const alpha=new Mask(1n,"α"),beta=new Mask(2n,"β");
    if(table.register(a,alpha)!==null||self.undo_log.logs.len())throw Error("closed");
    const root=log.start_snapshot(),mark=view.num_entries();
    if(table.register(same,beta)!==alpha.ty)throw Error("replacement");
    table.add_duplicate(a,alpha);
    if(view.num_entries().needs_reevaluation(1))throw Error("duplicates changed canonical input");
    const child=log.start_snapshot();
    self.undo_log.push({rust_type:"region_constraints::UndoLog",value:"區域"},impl_from<string>().RegionConstraintCollector);
    table.register(b,alpha);
    table.register(c,beta);
    if(!view.num_entries().needs_reevaluation(1))throw Error("changed keys");
    check(view.opaque_types_added_since(mark),[b,c,a],[alpha,beta,alpha]);
    check(view.iter_lookup_table(),[a,b,c],[beta,alpha,beta]);
    check(view.iter_duplicate_entries(),[a],[alpha]);
    if(!log.opaque_types_in_snapshot(child))throw Error("missing changes");
    commit(self,child);
    rollback_to(self,root);
    check(view.iter_opaque_types(),[a],[alpha]);
    const restart=log.start_snapshot();
    table.register(b,beta);
    table.register(c,alpha);
    table.add_duplicate(c,beta);
    commit(self,restart);
    view.remove(a,null);
    check(view.take_opaque_types(),[c,b,c],[alpha,beta,beta]);
    if(!view.is_empty())throw Error("take");
}
if(import.meta.main)verify();

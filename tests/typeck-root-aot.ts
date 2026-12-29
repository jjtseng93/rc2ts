import {exercise} from "./bound-queries-aot";
import {ItemLocalId} from "../src/hir-id";
import {TypeckRootCtxt} from "../output/rustc_hir_typeck/src/typeck_root_ctxt";
import {type traits} from "../output/rustc_hir_typeck/src/typeck_root_ctxt.api";
import {ObligationCause} from "../output/rustc_trait_selection/src/traits/engine.bounds";

type C=1;
function need(ok:boolean,msg:string){if(!ok)throw Error(msg);}
export function run(inspect?:(err:unknown,phase:number)=>void){
    const {infcx,env:param_env,body:{id,mod,owner,tcx,calls,setup}}=exercise();
    let during=0;
    function record(span:bigint){
        calls.push(String(span));
        if(during===1)root.register_predicate(ok);
        if(during===2)throw Error("中斷🚧");
    }
    setup(false,record);
    class Goal implements traits.PredicateObligation<C>{
        readonly param_env=param_env;
        readonly recursion_depth=0;
        readonly predicate={interner:1 as const};
        readonly cause;
        constructor(span:bigint,private escape=false){this.cause=ObligationCause.dummy_with_span<C>(span);}
        has_escaping_bound_vars(){return this.escape;}
        debug(){return "甲🦀";}
    }
    const ok=new Goal(3n),other=new Goal(4n),bad=new Goal(8n,true);
    const root=TypeckRootCtxt.new(tcx,id);
    const seq="mod,hir,infer,ignore,hir_typeck,opaque,build,";
    need(calls.join(",")===seq+"old","old solver");
    setup(true,record);
    const child=TypeckRootCtxt.new(tcx,id);
    need(calls.join(",")===seq+"next","order "+calls.join(","));
    need(root.mod_id===mod&&root.deref()===infcx&&root.checked_opaque_types_storage_entries.get()===null,"owner");
    {
        using results=root.typeck_results.borrow_mut();
        using otherResults=child.typeck_results.borrow();
        results.value.node_types.set(4,ok.predicate);
        need(results.value.hir_owner===owner&&results.value.tainted_by_errors===null&&!otherResults.value.node_types.size,"fresh");
        using table=root.locals.borrow_mut();
        table.value.entry({owner,local_id:new ItemLocalId(5)}).or_insert(ok.predicate);
        need(table.value.get({owner:{def_id:{local_def_index:34}},local_id:new ItemLocalId(5)})===ok.predicate,"HIR keys");
        using vars=root.diverging_type_vars.borrow_mut();
        vars.value.push(13);
        using fresh=child.diverging_type_vars.borrow();
        need(fresh.value.length===0,"independent");
    }
    calls.length=0;
    let caught=0;
    try{root.register_predicates([ok,bad,other]);}
    catch(e){inspect?.(e,0);caught++;}
    need(root.register_infer_ok_obligations({value:mod,obligations:[other,ok]})===mod,"result");
    child.register_predicate(other);
    for(during=1;during<=2;during++){
        try{root.register_predicate(other);}
        catch(e){inspect?.(e,during);caught++;}
    }
    need(caught===3,"recovery");
    root.register_predicate(ok);
    need(calls.join(",")==="3,4,3,4,4,4,3","registration "+calls.join(","));
    return calls.length;
}
if(import.meta.main)console.log(run());

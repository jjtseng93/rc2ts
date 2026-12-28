import {TypeRelation} from "../src/relation";
import {EvalCtxt,Impl} from "../src/solver";
import {Ty,FnCtxt,Generics,GenericParamDef,PathSegment,FnSig} from "../src/generic-types";
import {relate} from "../output/rustc_type_ir/src/relate.partial";
import {check_generic_arg_count} from "../output/rustc_hir_analysis/src/hir_ty_lowering/generics.partial";
import {inferred_kind,instantiate_value_path} from "../output/rustc_hir_typeck/src/fn_ctxt/_impl.partial";
import {collect_items_root} from "../output/rustc_monomorphize/src/collector.partial";
import {Limit,SharedState} from "../src/mono";

const ir=new Ty("i32"),p=new GenericParamDef("X",false,[new Ty("Foo")]);
const cx=new EvalCtxt(),rel=new TypeRelation();
cx.tcx.impls.push(new Impl(0,"Foo",ir,new Generics([],ir)));
const fn=new FnCtxt(new Generics([p],new Ty("X")),rel,"id",o=>cx.prove(o.predicate,o.span));
check_generic_arg_count(new PathSegment(0,true),fn.tcx);
const arg=inferred_kind(fn,[],p,true);
relate(rel,new FnSig([arg,arg]),new FnSig([ir,ir]));
const result=instantiate_value_path(fn,"id","id",[rel.resolve(arg)],"main");
const state=new SharedState();
collect_items_root({items_of_instance:()=>[{node:"id",span:"call"}],def_id:s=>s,def_path_str:s=>s},
  {node:"main",span:"root"},state,new Limit());
if(result.identText!=="i32"||state.visited.seen.size!==2)throw Error("generic probe");
const limit=new Limit(1);
if(!limit.value_within_limit(1)||limit.value_within_limit(2))throw Error("recursion depth boundary");

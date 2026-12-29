import {Graph,Node,OverlapMode,Children,ancestors} from "../output/rustc_middle/src/traits/specialization_graph";
import {DefIdMap,Ref,DefId,RustcStrictCoherence,TyCtxt} from "../output/rustc_middle/src/traits/specialization_graph.api";
class Parsed{readonly tag=0;constructor(readonly v0:Strict){}}
class Strict{readonly tag=RustcStrictCoherence;readonly v0={lo:11,hi:19}}
class Id{
 constructor(readonly krate:number,readonly index:number){}
 clone(){return new Id(this.krate,this.index)}
 is_local(){return this.krate===0}
 get_attrs(){return this.index===2?[new Parsed(new Strict())]:[]}
 debug(){return "DefId("+this.krate+":"+this.index+")"}
}
const trait=new Id(0,2),start=new Id(0,1),ext=new Id(2,3),key=new Id(0,5);
const graph=Graph.new();
graph.parents.insert(start,ext);
graph.children.insert(ext,new Children());
class Context implements TyCtxt{
 enabled=false;
 failure=0;
 msgs=0;
 specializable=false;
 is_default(){return this.specializable}
 defaultness(){return this}
 type_of(){return this}
 instantiate_identity(){return this}
 skip_normalization(){return this}
 error_reported(){return this.failure===2?{ok:false as const,error:{reported:"type"},value:undefined}:{ok:true as const,value:undefined,error:undefined}}
 specialization_graph_of(){return this.failure===1?{ok:false as const,error:{reported:"query"},value:undefined}:{ok:true as const,value:graph,error:undefined}}
 impl_parent(){return new Ref<DefId>(undefined)}
 impl_item_implementor_ids(id:DefId){return id.krate===2?table:empty}
 associated_item(){return this}
 def_span(){return {lo:4,hi:8}}
 dcx(){return this}
 emit_err(diag:{attr_span:{lo:number}}){if(diag.attr_span.lo!==11)throw Error("span");this.msgs++}
 features(){return this}
 with_negative_coherence(){return this.enabled}
}
const table=new DefIdMap<DefId>(),empty=new DefIdMap<DefId>();table.insert(key,key);
const tcx=new Context();
const mode=OverlapMode.get(tcx,trait);
tcx.enabled=true;
const enabled=OverlapMode.get(tcx,trait);
const implicit=OverlapMode.get(tcx,start);
if(mode!==OverlapMode.Stable||tcx.msgs!==1||enabled!==OverlapMode.Strict||implicit!==OverlapMode.WithNegative||
!OverlapMode.use_negative_impl(enabled)||!OverlapMode.use_implicit_negative(mode))throw Error("modes");
const result=ancestors(tcx,trait,start);
if(!result.ok)throw Error("ancestors");
const leaf=result.value.leaf_def(tcx,key);
if(!leaf?.is_final()||leaf.finalizing_node?.def_id()!==start||leaf.defining_node.def_id().krate!==ext.krate)throw Error("leaf");
const walk=ancestors(tcx,trait,new Id(0,1));
if(!walk.ok||walk.value.next()?.is_from_trait()||walk.value.next()?.def_id().krate!==ext.krate||!walk.value.next()?.is_from_trait()||walk.value.next()!==undefined)throw Error("walk");
if(!Node.Trait(trait).item(tcx,key))throw Error("trait");
tcx.specializable=true;
const other=ancestors(tcx,trait,ext);
if(!other.ok)throw Error("external");
const defaulted=other.value.leaf_def(tcx,key);
if(!defaulted||defaulted.is_final())throw Error("default item");
for(const stage of [1,2]){
 tcx.failure=stage;
 const r=ancestors(tcx,trait,start);
 if(r.ok||r.error.reported!==(stage===1?"query":"type"))throw Error("error");
}
console.log("impl",tcx.msgs,leaf.is_final());

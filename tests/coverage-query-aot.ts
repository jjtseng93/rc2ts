import {provide} from "../output/rustc_mir_transform/src/coverage/query";
import {CoverageAttrKind,Coverage,type Providers,type LocalDefId,type TyCtxt,type Body,type Statement,type ty} from "../output/rustc_mir_transform/src/coverage/query.api";
import {BasicCoverageBlock as B,type CoverageMirInfo} from "../output/rustc_middle/src/mir/coverage";
import {CallKind} from "../output/rustc_middle/src/ty/instance.mir";
import {prepare_bcb_counters_data} from "../output/rustc_mir_transform/src/coverage/counters";
import {Graph} from "./counters-aot";

const providers:Providers={queries:{}};
provide(providers);
export const q=providers.queries;

class Value{readonly tag=Coverage;constructor(readonly v0:CoverageAttrKind){}}
class Parsed{readonly tag=0;constructor(readonly v0:Value){}}
export class Local implements LocalDefId{
    private records:Parsed[]=[];
    readonly id:ty.DefId;
    constructor(readonly local_def_index:number,readonly attrs:CoverageAttrKind[]=[],readonly parent:Local|null=null){
        for(const kind of attrs)this.records.push(new Parsed(new Value(kind)));
        this.id={index:local_def_index as ty.DefId["index"],krate:0 as ty.DefId["krate"],debug(){return "local";}};
    }
    to_def_id(){return this.id;}
    get_attrs(){return this.records;}
}
type DefTag=ReturnType<TyCtxt<unknown>["def_kind"]>["tag"];
class Kind {
    constructor(readonly tag:DefTag){}
    is_fn_like(){return this.tag==="Fn"||this.tag==="AssocFn"||this.tag==="Closure"||this.tag==="SyntheticCoroutineBody";}
}
const b=B.from_usize;
export function mark(n:number,scope:number):Statement<unknown>{
    return {kind:{tag:"Coverage",Coverage:{tag:"VirtualCounter",VirtualCounter:{bcb:b(n)}}},source_info:{scope}};
}
export class Context implements TyCtxt<unknown>{
    attrs=0;
    tag:DefTag="Fn";
    always=false;
    derived=false;
    calls=0;
    constructor(readonly body:Body<unknown>){}
    def_kind(){return new Kind(this.tag);}
    constness(){this.calls++;return {tag:"Const" as const,always:this.always};}
    codegen_fn_attrs(){return {flags:{contains:(mask:number)=>(this.attrs&mask)===mask}};}
    is_automatically_derived(){return this.derived;}
    opt_local_parent(id:Local){return id.parent;}
    coverage_attr_on(id:LocalDefId):boolean{return q.coverage_attr_on!(this,id);}
    instance_mir(instance:ty.InstanceKind<unknown>){if(instance.tag!=="Item")throw Error("expected item");return this.body;}
}
export function inputs(){
    const info:CoverageMirInfo={function_source_hash:1n,...prepare_bcb_counters_data(new Graph()),mappings:[
        {span:0n,kind:{tag:"Code",Code:{bcb:b(0)}}},
        {span:2n,kind:{tag:"Branch",Branch:{true_bcb:b(1),false_bcb:b(2)}}},
        {span:5n,kind:{tag:"Branch",Branch:{true_bcb:b(3),false_bcb:b(4)}}},
    ]};
    const cx=new Context({basic_blocks:[{statements:[mark(2,1),mark(1,0),mark(0,0)]},{statements:[mark(3,0),mark(4,0),mark(5,0)]}],
        source_scopes:[{inlined:null,inlined_parent_scope:null},{inlined:null,inlined_parent_scope:0}],coverage_mir_info:info});
    return {cx,info};
}
export function run(){
    const {cx,info}=inputs();
    const root=new Local(0,[CoverageAttrKind.Off]),key=new Local(1,[],root);
    if(q.is_eligible_for_coverage!(cx,key))throw Error("inherited off");
    const local=new Local(2,[CoverageAttrKind.On],root);
    if(!q.is_eligible_for_coverage!(cx,local))throw Error("local on");
    const instance=new CallKind<unknown>("Item",local.id);
    const result=q.coverage_codegen_info!(cx,instance);
    if(result===null||result.term_for_bcb[2]?.tag!=="Zero")throw Error("removed counter");
    return info.priority_list.join(",")+";"+result.num_counters+";"+result.expressions.length;
}
if(import.meta.main)console.log(run());

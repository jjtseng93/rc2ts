import {target_specific_checks as check} from "../output/rustc_monomorphize/src/graph_checks/mod"
import {Span,MonoItem,Refs,Items,StaticUses} from "../output/rustc_monomorphize/src/graph_checks/statics.inputs"
class Ctx{
    readonly sess={target:{llvm_target:"arm64🌌",options:{static_initializer_must_be_acyclic:true}}}
    def_span(d:bigint){const at=100-Number(d);return Span.with_root_ctxt(at,at+3)}
    def_path_str(d:bigint){return "物件🦀"+String(d)}
    dcx(){return this}
    emit_err(d:{head:string,target:string,labels:Span[],span:Span,label:string,message:string,note:string}){
        console.log(d.label,d.head,d.target,d.span.lo(),d.labels.map(x=>x.lo()).join(","))
    }
}
const tcx=new Ctx(),a=MonoItem.Static(2n),b=MonoItem.Static(4n),c=MonoItem.Static(5n),d=MonoItem.Static(9n),e=MonoItem.Static(15n),x=MonoItem.Fn({}),y=MonoItem.GlobalAsm({})
const used_map=new StaticUses<Refs<MonoItem>>()
used_map.insert(a,new Refs([b,x,e,b]))
used_map.insert(b,new Refs([a]))
used_map.insert(c,new Refs([c,y,d]))
used_map.insert(d,new Refs([]))
check(tcx,new Items([a,b,b,c,x,y,d]),{used_map})

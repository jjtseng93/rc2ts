import {HirId} from "../output/rustc_hir_id/src/lib.partial";
import {dump_symbol_names_and_def_paths as report} from "../output/rustc_symbol_mangling/src/test";
import {
    with_no_trimmed_paths,SpanAttribute,RustcDumpSymbolName,RustcDumpDefPath,type TyCtxt,type LocalDefId,type DefId,
    type Args,type Instance,type Span,type Attr,type Param,
} from "../output/rustc_symbol_mangling/src/test.api";

class Location implements Span{
    constructor(readonly lo:number,readonly hi:number){}
    to(other:Span):Location{
        if(!(other instanceof Location))throw Error("unexpected span");
        return new Location(this.lo,other.hi)
    }
}
function point(span:Span):Location{
    if(!(span instanceof Location))throw Error("unexpected span");
    return span;
}
class Builder{
    constructor(readonly names:string[]){}
    note(s:string){this.names.push(s)}
    emit_err(){this.names.push("emit")}
}
class Argument{
    constructor(readonly value:number){}
    debug(){return String(this.value)}
}
class List implements Args{
    constructor(readonly items:readonly {value:unknown;debug(pretty:boolean):string}[],readonly escaping:boolean){}
    debug(){return "args"}
    has_escaping_bound_vars(){return this.escaping}
}
export class Context implements TyCtxt{
    readonly events:string[]=[];
    readonly dep_graph=this;
    enabled=true;
    escaping=false;
    panic=false;
    ignored=false;
    features(){return this}
    rustc_attrs(){return this.enabled}
    with_ignore(f:()=>void){
        this.ignored=true;
        try{f()}finally{this.ignored=false}
    }
    hir_crate_items(){
        if(!this.ignored)throw Error("tracked");
        return this;
    }
    owners(){return [0,1,2,3].map(n=>({def_id:{local_def_index:n}}))}
    DEF_ID_DEBUG(id:{index:number;krate:number},pretty:boolean){return "id"+id.index+(pretty?"#":"")}
    local_def_id_to_hir_id(id:LocalDefId){return HirId.make_owner(id)}
    hir_attrs(id:HirId){
        const i=id.owner.def_id.local_def_index;
        if(!i)throw Error("root visited");
        const list:Attr[]=[{tag:1},{tag:2},{tag:0,v0:0},{tag:0,v0:{tag:-1}}];
        if(i<3)list.push({tag:0,v0:new SpanAttribute(RustcDumpSymbolName,new Location(i,i+1))});
        if(i!==2)list.push({tag:0,v0:new SpanAttribute(RustcDumpDefPath,new Location(i+3,i+5))});
        if(i===1)list.push({tag:0,v0:new SpanAttribute(RustcDumpSymbolName,new Location(42,43))});
        return list;
    }
    generics_of(id:DefId){
        this.events.push("generics "+id.index);
        return {parent:null,own_params:[{index:0},{index:1}],count(){return 2},debug(){return "params"}}
    }
    mk_param_from_def(param:Param){return new Argument(param.index)}
    mk_args(items:Args["items"]){return new List(items,this.escaping)}
    erase_and_anonymize_regions(args:Args){
        this.events.push("erase "+args.items.length);
        return args
    }
    symbol_name(instance:Instance<unknown>){
        return {name:instance.def.Item.index===1?"_Rfoo":"literal"}
    }
    def_span(id:DefId){return new Location(id.index,id.index+20)}
    def_path_str(id:LocalDefId){
        if(!with_no_trimmed_paths())throw Error("trimmed");
        if(this.panic)throw Error("path");
        return "測試🦀::item"+id.local_def_index;
    }
    dcx(){return this}
    span_err(span:Span,message:string){
        const s=point(span);
        this.events.push(s.lo+".."+s.hi+" "+message)
    }
    struct_span_err(span:Span,message:string){
        this.span_err(span,message);
        return new Builder(this.events)
    }
}
export const library={try_demangle(s:string){
    return s==="_Rfoo"?{to_string(){return "測試🦀::foo::hash"},alternate(){return "測試🦀::foo"}}:null
}};
if(import.meta.main){
    const tcx=new Context();
    report(tcx,library);
    console.log(tcx.events.join("\n"));
    console.log(tcx.ignored,with_no_trimmed_paths())
}

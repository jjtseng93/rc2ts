import {ExportedSymbol as E,symbol_name_for_local_instance as name,metadata_symbol_name,is_below_threshold,SymbolExportLevel} from "../output/rustc_middle/src/middle/exported_symbols";
import {type DefId,type TyCtxt,Shim,LangItem} from "../output/rustc_middle/src/ty/instance.names";
import {Instance as Raw} from "../output/rustc_middle/src/ty/instance.dispatch";
import {type Instance,type TyCtxt as Query,DefKind,TypeVisitor} from "../output/rustc_middle/src/ty/instance.resolve.inputs";
import {Ok,Err} from "../src/compat";
class Id{
    constructor(readonly index:DefId["index"],readonly krate:DefId["krate"]){}
    debug(){return String(this.index)}
    is_local(){return this.krate===0}
}
function id(n:number){
    if(!Number.isSafeInteger(n)||n<0)throw Error("invalid DefId");
    return new Id(n as DefId["index"],0 as DefId["krate"]);
}
class Span{
    readonly hi:number=12;
    constructor(readonly lo:number){}
    is_dummy(){return this.lo===0&&this.hi===0}
}
type V=TypeVisitor<Query<number>>;
class Arg{
    visits=0;
    constructor(readonly value:number){}
    debug(){return String(this.value)}
    into(){return this}
    ty_adt_def(){return this.value===42?this:null}
    did(){return id(9)}
    visit_with(v:V){v.visit_ty(this)}
    super_visit_with(_v:V){this.visits++}
}
class Args{
    readonly items:Arg[];constructor(input:readonly Arg[]){this.items=Array.from(input)}
    debug(){return "args"}
    has_escaping_bound_vars(){return this.items.some(a=>a.value<0)}
    visit_with(v:V){for(const arg of this.items)arg.visit_with(v)}
}
class Generics{
    readonly parent=null;
    readonly own_params=[{index:0,kind:"Lifetime" as "Lifetime"|"Type"|"Const"}];
    debug(){return "generics"}
    count(){return this.own_params.length}
}
class Context implements TyCtxt<number>{
    declare Ty:Arg;
    declare Clauses:Arg;
    declare ErrorGuaranteed:{};
    sess={opts:{unstable_opts:{enforce_type_length_limit:true}}};
    lifetimes={re_erased:new Arg(6)};
    limit=8n;
    queries=0;
    spans=0;
    def_kind(){return {tag:DefKind.Fn as const}}
    type_length_limit(){return this}
    value_within_limit(n:bigint){return n<=this.limit}
    erase_and_anonymize_regions(input:unknown){return input}
    resolve_instance_raw(_input:unknown){this.queries++;return this.queries===4?Err({}):Ok(this)}
    def_id(){return id(7)}
    readonly defs=new Generics();
    generics_of(){return this.defs}
    mk_args(args:readonly Arg[]){return new Args(args)}
    mk_param_from_def(p:{index:number}){return new Arg(p.index)}
    require_lang_item(item:LangItem){return id(item===LangItem.DropGlue?10:11)}
    symbol_name(i:Raw<number>|Instance<number>|Shim){
        if(i instanceof Shim)return {name:"tls "+i.def.Shim.ThreadLocal.index};
        if(!(i instanceof Raw))return {name:"resolved"};
        return {name:"direct "+i.def.Item.index+" "+i.args.items[0]?.value};
    }
    crate_name(krate:number){return "本地🦀"+krate}
    stable_crate_id(){return 0xabcden}
    def_span(){this.spans++;return new Span(5)}
    dcx(){return this}
    emit_fatal(d:{span:{lo:number};type_length:bigint}):never{throw Error("limit "+d.type_length)}
    def_path_str_with_args(p:DefId){return "函式"+p.index}
    hir_span_if_local(){return new Span(7)}
}
const tcx=new Context(),t=new Arg(42),arg=new Arg(23),d=id(8);
for(const s of [E.NonGeneric(d),E.Generic<number>(d,tcx.mk_args([arg])),E.DropGlue<number>(t),
    E.AsyncDropGlueCtorShim<number>(t),E.AsyncDropGlue<number>(d,t),E.ThreadLocalShim(d),E.NoDefId<number>({name:"無"})]){
    console.log(name<number>(s,tcx).name);
}
for(let i=0;i<2;i++){tcx.limit=i===0?8n:0n;try{name<number>(E.AsyncDropGlue<number>(d,t),tcx)}catch(e){console.log(String(e))}}
console.log(metadata_symbol_name(tcx),tcx.queries,tcx.spans,t.visits,is_below_threshold(SymbolExportLevel.Rust,SymbolExportLevel.C));

for(const kind of ["Type","Const"] as const){
    tcx.defs.own_params[0]!.kind=kind;
    try{name<number>(E.NonGeneric(d),tcx)}
    catch(e){console.log(String(e))}
}
try{name<number>(E.Generic<number>(d,tcx.mk_args([new Arg(-1)])),tcx)}
catch(e){console.log(String(e))}

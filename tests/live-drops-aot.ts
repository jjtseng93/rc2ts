import {checking_enabled,check_live_drops} from "../output/rustc_const_eval/src/check_consts/post_drop_elaboration";
import {ConstCx,is_fn_or_trait_safe_to_expose_on_stable} from "../output/rustc_const_eval/src/check_consts/mod.const";
import type {Checker} from "../output/rustc_const_eval/src/check_consts/check.drop";
import type {ops,Qualif} from "../output/rustc_const_eval/src/check_consts/check.api";
import {ConstContext,RustcDoNotConstCheck,RustcAllowConstFnUnstable,sym,type Attribute,type BasicBlockData,
    type Body,type DefId,type Ty,type TypingEnv} from "../output/rustc_const_eval/src/check_consts/post_drop_elaboration.api";
import {SourceInfo,type BasicBlock,type Span,type Local,type Location,type PlaceElem} from "../output/rustc_middle/src/mir/mod.walk";
import type {UnwindAction} from "types/rustc_middle/mir/syntax";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import {ThinVec,OwnedVec} from "../src/collections";

const local=0 as Local;
const site=(lo:number)=>({lo} as Span&{lo:number});
const info=(lo:number)=>SourceInfo.outermost(site(lo));
class Tool {readonly tag=1;}
class Parsed {
    readonly tag=0;
    constructor(readonly tag_id:number,readonly payload:ReturnType<typeof AttributeKind.RustcAllowConstFnUnstable>|null){}
    get v0(){return this.payload===null?this.tag_id:this.payload;}
}

class Owner {
    attrs:Attribute[]=[];
    constructor(readonly here=true){}
    expect_local(){if(!this.here)throw Error("external");return this;}
    to_def_id(){return this;}
    def_id(){return this;}
    get_attrs(){return this.attrs;}
    is_local(){return this.here;}
}
class InputTy {
    constructor(readonly opaque:boolean){}
    has_opaque_types(){return this.opaque;}
}
const ty=new InputTy(false) as Ty&InputTy;
const opaque=new InputTy(true) as Ty&InputTy;
const work:Location[]=[];
class Target {
    local=local;
    projection:PlaceElem<unknown>[];
    constructor(readonly indirect:boolean){this.projection=indirect?[{kind:"Deref"}]:[];}
    ty(){return {ty};}
    as_local(){return this.indirect?null:local;}
}
class Drop {
    readonly tag="Drop";
    readonly target=0 as BasicBlock;
    readonly unwind={} as UnwindAction;
    readonly replace=false;
    readonly drop=null;
    constructor(readonly place:Target){}
}
class Return {readonly tag="Return";}
class Exit {
    constructor(readonly source_info:SourceInfo,readonly kind:BasicBlockData["terminator"]["kind"]){}
}
function drop(lo:number,indirect=false,is_cleanup=false):BasicBlockData{
    const place=new Target(indirect);
    return {is_cleanup,statements:[{kind:{kind:"Nop"},source_info:info(lo-1),debuginfos:[]}],after_last_stmt_debuginfos:[],
        terminator:new Exit(info(lo),new Drop(place))};
}
class Input implements Body {
    source=new Owner();
    span=site(1);
    coroutine=null;
    required_consts=null;
    user_type_annotations=[{span:site(9),inferred_ty:ty}];
    var_debug_info=OwnedVec.new<never>();
    source_scopes=[];
    local_decls=[{ty,user_ty:null,source_info:info(5)}];
    basic_blocks:BasicBlockData[]=[drop(10,false,true),drop(20),drop(30,true),drop(40),drop(50),
        {is_cleanup:false,statements:[],after_last_stmt_debuginfos:[],terminator:new Exit(info(60),new Return())}];
    typing_env(){return {} as TypingEnv;}
}
class Query {
    constructor(readonly enabled:boolean){}
    calls=0;
    in_any_value_of_ty(){this.calls++;return this.enabled;}
}
class Results {
    position=-1;
    constructor(readonly q:Qualif,readonly matches:Qualif){}
    iterate_to_fixpoint(){return this;}
    into_results_cursor(){return this;}
    seek_before_primary_effect(location:Location){work.push(location);this.position=location.block;}
    get(){return this;}
    contains(index:Local){return this.position!==4&&index===local&&(this.q===this.matches||this.position!==3);}
}
class Stability {
    constructor(readonly stable:boolean,readonly const_stable_indirect:boolean){}
    is_const_stable(){return this.stable;}
}
class Analysis {
    count=0;
    constructor(readonly check:Qualif){}
    new(_cx:ConstCx,Q:Qualif){this.count++;return new Results(Q,this.check);}
}
class Queries {
    sess={opts:{unstable_opts:{force_unstable_if_unmarked:false}}};
    kind:ConstContext|null=ConstContext.ConstFn;
    enabled=true;
    staged=false;
    parent:DefId|null=null;
    constant=false;
    stab:Stability|null=null;
    indirect=false;
    events:{op:ops.LiveDrop;span:Span}[]=[];
    qualifs={HasMutInterior:new Query(false),NeedsDrop:new Query(true),NeedsNonConstDrop:new Query(false)};
    FlowSensitiveAnalysis=new Analysis(this.qualifs.NeedsDrop);
    check_op_spanned(_self:Checker,op:ops.LiveDrop,span:Span){this.events.push({op,span});}
    hir_body_const_context(){return this.kind;}
    features(){return this;}
    staged_api(){return this.staged;}
    const_precise_live_drops(){return this.enabled;}
    trait_of_assoc(id:DefId){return this.parent===id?null:this.parent;}
    is_const_trait(){return this.constant;}
    lookup_const_stability(){return this.stab;}
    intrinsic(){return this.indirect?{const_stable_indirect:true}:null;}
}
export function visit(){
    work.length=0;
    const tcx=new Queries(),body=new Input();
    body.local_decls[0].ty=opaque;
    check_live_drops(tcx,body);
    return {events:tcx.events,work,tcx,body};
}
export function skips(){
    const tcx=new Queries(),body=new Input(),id=body.source;
    tcx.kind=null;
    check_live_drops(tcx,body);
    tcx.kind=ConstContext.ConstFn;
    id.attrs.push(new Parsed(AttributeKind.RustcDoNotConstCheck,null));
    check_live_drops(tcx,body);
    id.attrs.length=0;
    tcx.enabled=false;
    check_live_drops(tcx,body);
    tcx.enabled=true;
    tcx.staged=true;
    check_live_drops(tcx,body);
    const ccx=ConstCx.new(tcx,body);
    id.attrs.push(new Tool(),new Parsed(RustcAllowConstFnUnstable,AttributeKind.RustcAllowConstFnUnstable(ThinVec.collect(["蟹🦀"]),site(3))));
    if (RustcDoNotConstCheck !== AttributeKind.RustcDoNotConstCheck) throw Error('attribute tag mismatch');
    const denied=checking_enabled(ccx);
    id.attrs.push(new Parsed(RustcAllowConstFnUnstable,AttributeKind.RustcAllowConstFnUnstable(ThinVec.collect(["測試",sym.const_precise_live_drops]),site(3))));
    return [tcx.events.length,tcx.FlowSensitiveAnalysis.count,denied,checking_enabled(ccx)];
}
export function trait(){
    const tcx=new Queries(),body=new Input(),id=body.source;
    const stable=()=>is_fn_or_trait_safe_to_expose_on_stable(tcx,id);
    tcx.staged=true;
    tcx.parent=new Owner(false);
    const ordinary=stable();
    tcx.constant=true;
    const foreign=stable();
    tcx.stab=new Stability(false,false);
    const unstable=stable();
    tcx.indirect=true;
    const intrinsic=stable();
    tcx.indirect=false;
    tcx.stab=new Stability(false,true);
    const indirect=stable();
    tcx.stab=new Stability(true,false);
    return [ordinary,foreign,unstable,intrinsic,indirect,stable()];
}
export function report(){
    const v=visit();
    return [v.events.length,v.tcx.FlowSensitiveAnalysis.count,v.work.length,...skips(),...trait()].join(",");
}
export {Queries,Input,Query,Stability,Parsed};
if(import.meta.main)console.log(report());

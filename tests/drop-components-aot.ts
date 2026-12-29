import {CheckedResult,Ok,Err} from "../src/compat";
import {extract_component_with_significant_dtor,ty_dtor_span} from "../output/rustc_middle/src/ty/significant_drop_order";
import {type Ty,type DefId,TypingEnv,type TyCtxt} from "../output/rustc_middle/src/ty/significant_drop_order.api";
class Name {
    constructor(readonly value:string){}
    as_str(){return this.value}
}
class Token implements Ty<number>{
    constructor(readonly description:ReturnType<Ty<number>["kind"]>){}
    kind(){return this.description}
}
class Argument{
    constructor(readonly ty:Token|null){}
    as_type(){return this.ty}
}
class Adt{
    constructor(readonly id:DefId,readonly children:Argument[]){}
    did(){return this.id}
    as_slice(){return this.children}
}
function adt(index:number,krate:number,children:Argument[]){
    const a=new Adt({index,krate},children);
    return new Token({tag:"Adt",def:a,args:a,did:null})
}
const leaf=new Token({tag:"Param",def:null,args:null,did:null}),other=new Token({tag:"Foreign",def:null,args:null,did:{index:4,krate:0}});
const table=adt(2,1,[new Argument(leaf)]);
const drain=adt(3,1,[new Argument(null),new Argument(leaf)]);
const ignored=adt(0,2,[]),root=new Token({tag:"Bool",def:null,args:null,did:null});
const tcx:TyCtxt<number>={
    def_key(did){
        const data=did.index===0?{tag:"CrateRoot" as const,symbol:null}:
            {tag:"TypeNs" as const,symbol:new Name(did.index===1?"raw":did.index===2?"RawTable":"RawDrain")};
        return {parent:did.index===0?null:did.index===1?0:1,disambiguated_data:{data}};
    },
    crate_name(n){return new Name(n===1?"hashbrown":n===2?"syn":"本地🦀")},
    adt_destructor(id){return id.index===2?{did:{index:8,krate:1}}:null},
    def_span(id){return {lo:id.index,hi:id.index+1}},
    parent(id){return {krate:id.krate,index:id.index+2}},
    try_normalize_erasing_regions(_env,u){return new CheckedResult(u.value===root?Err("🦀"):Ok(u.skip_normalization()))},
    list_significant_drop_tys(q){return q.value===root?[table,drain,ignored,other]:[other,table]}
};
const out=extract_component_with_significant_dtor(tcx,TypingEnv.fully_monomorphized<number>(),root);
console.log(out.rows.length,out.rows[0]===other,ty_dtor_span(tcx,table)?.lo,ty_dtor_span(tcx,other)?.lo,ty_dtor_span(tcx,leaf)===null);
import {onSpan,onSpanTransition} from "../src/host-spans";
import {onTrace} from "../src/flow";
let depth=0,exits=0,typed=0,seen=0,names=0;
const off=onSpanTransition((_name,phase)=>{
    if(phase==="enter")depth++;else{depth--;exits++}
});
const drop=onSpan(e=>{
    if(e.field==="ty"&&e.value===root)typed++;
    if(e.field==="ty_seen")seen++;
});
const stop=onTrace(e=>{if(e.pattern==="")names++});
extract_component_with_significant_dtor(tcx,TypingEnv.fully_monomorphized<number>(),root);
let message="";
try{ty_dtor_span(tcx,new Token({tag:"View",def:null,args:null,did:null}))}
catch(e){message=String(e)}
off();drop();stop();
ty_dtor_span(tcx,drain);
console.log(depth,exits,typed,seen,names,message);

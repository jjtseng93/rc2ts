import {Subdiagnostic_for_SingleLabelManySpans,DiagSymbolList,IntoDiagArg_for_DiagLocation,IntoDiagArg_for_DiagSymbolList,FromIterator_S_for_DiagSymbolList} from "../output/rustc_errors/src/diagnostic_impls";
import {IntoIterator,type Span,Clone_for_DiagSymbolList,Subdiagnostic_for_ElidedLifetimeInPathSubdiag} from "../output/rustc_errors/src/diagnostic_impls.api";
import {Diag} from "../output/rustc_errors/src/diagnostic.state";
import type {DiagCtxtHandle,Level} from "../output/rustc_errors/src/diagnostic.state_api";
import {Location} from "../src/host-api";

const dcx={} as DiagCtxtHandle,level={} as Level;
const at=Location.caller("目錄/診斷🦀.rs",3,17);
export function site(){
    const input:Omit<Span,symbol>={
        is_empty(){return false;},
        ctxt(){return {outer_expn_data(){return {call_site:value}}};},
        overlaps_or_adjacent(other:unknown){return other===value;},
        in_derive_expansion(){return false;}
    };
    const value=input as Span;
    return value;
}
export function show(count:number){
    const first=site(),second=site();
    const diag=Diag.new(dcx,level,"主訊息",at);
    Subdiagnostic_for_SingleLabelManySpans.add_to_diag({spans:[first,second],label:"位置🐋"},diag);
    Subdiagnostic_for_ElidedLifetimeInPathSubdiag.add_to_diag({
        expected:{span:first,count},
        indicate:count===0?null:{span:second,count,suggestion:"<'_>"},
    },diag);
    return {diag,first,second};
}
export function list(){
    const names=["值🦀","e\u0301","`甲`"];
    const iter=new IntoIterator(new Set(names));
    const symbols=FromIterator_S_for_DiagSymbolList.from_iter(iter);
    if(!(symbols instanceof DiagSymbolList))throw Error("From<Vec>");
    const copy=Clone_for_DiagSymbolList.clone(symbols,s=>s);
    const value=IntoDiagArg_for_DiagSymbolList.full_string(copy);
    if(value.tag!=="StrListSepByAnd"||copy._0===symbols._0)throw Error("clone");
    return value.data;
}
if(import.meta.main){
    const values=list();
    if(!Array.isArray(values))throw TypeError("diagnostic argument list");
    console.log(values.join(" + "));
    for(const count of [1,2,0]){
        const {diag}=show(count),state=diag.diag!;
        const location=IntoDiagArg_for_DiagLocation.full_string(state.emitted_at);
        if(location.tag!=="Str"||state.suggestions.tag!=="Enabled")throw Error("invalid diagnostic");
        const labels=state.span.span_labels;
        console.log(location.data,labels[0][1],labels[1][1],labels[2][1],state.suggestions.data[0]?.msg??"-");
    }
}

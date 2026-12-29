import {MultiSpan} from "../output/rustc_error_messages/src/lib.labels";
import {RegionExplanation as Note,PrefixKind as P,SuffixKind as S} from "../output/rustc_trait_selection/src/diagnostics/note_and_explain";
import {Diag,type Span,type TyCtxt} from "../output/rustc_trait_selection/src/diagnostics/note_and_explain.api";
import type {DiagCtxtHandle,Level} from "../output/rustc_errors/src/diagnostic.state_api";
import {Kind as K,RegionKind,ty} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/util.api";
import {Location} from "../src/host-api";
import {Reporter,early,eternal,anon} from "./lifetime-conflict-aot";
import {R,key} from "./region-params-aot";
import {span as found} from "./hir-nodes";

export const decl={} as Span,param={} as Span;
export class Explain extends Reporter implements TyCtxt<never>{
    find=true;
    missing=false;
    seen="";
    hir_get_generics(){return this.missing?null:this}
    get_named(name:string){this.seen=name;return this.find?{span:param}:null}
    def_span(){return decl}
}
export const later=new R(K.Late({scope:key,kind:ty.LateParamRegionKind.Named(key)}),"'_");
export const env=new R(K.Late({scope:key,kind:ty.LateParamRegionKind.ClosureEnv()}),"環境🦀");
export function diagnostic(){
    return Diag.new({} as DiagCtxtHandle,{} as Level,"📝",Location.caller("壽命.rs",5,10));
}
export function run(){
    const tcx=new Explain(),diag=diagnostic();
    Note.new(tcx,key,early,null,P.RefValidFor,S.Continues)!.add_to_diag(diag);
    Note.new(tcx,key,eternal,null,P.Empty,S.Empty)!.add_to_diag(diag);
    Note.new(tcx,key,eternal,param,P.DataValidFor,S.ReqByBinding)!.add_to_diag(diag);
    Note.new(tcx,key,anon,null,P.TypeSatisfy,S.Empty)!.add_to_diag(diag);
    tcx.proper=false;
    Note.new(tcx,key,later,null,P.Empty,S.Empty)!.add_to_diag(diag);
    Note.new(tcx,key,env,null,P.TypeOutlive,S.Empty)!.add_to_diag(diag);
    tcx.name="'值";
    tcx.missing=true;
    Note.new(tcx,key,later,null,P.LfMustOutlive,S.Empty)!.add_to_diag(diag);
    if(Note.new(tcx,key,new R(K.Other(RegionKind.ReError)),null,P.Empty,S.Empty))throw Error("unexpected region");
    let children=diag.diag!.children;
    function primary(sp:MultiSpan){if(!(sp instanceof MultiSpan))throw Error("MultiSpan");return sp.primary_spans}
    if(children.length!==7||primary(children[0].span)[0]!==param||primary(children[1].span).length||
        primary(children[2].span)[0]!==param||primary(children[3].span)[0]!==found||
        primary(children[4].span)[0]!==param||primary(children[5].span)[0]!==decl||
        primary(children[6].span)[0]!==decl)throw Error("span");
    for(let child of children)console.log(child.messages[0][0]);
}
if(import.meta.main)run();

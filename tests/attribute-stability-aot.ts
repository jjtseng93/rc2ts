import {check_attribute_stability,unstable} from "../output/rustc_attr_parsing/src/stability";
import {type AttributeParser,type Span,ShouldEmit,AttributeStability} from "../output/rustc_attr_parsing/src/stability.api";
import {type Loc,type Note,type Span as Label,type DiagCtxtHandle,type Level} from "../output/rustc_session/src/diagnostics.gate";
import type {FeatureGateError} from "../output/rustc_session/src/diagnostics.features";
import {LoopMatchParser} from "../output/rustc_attr_parsing/src/attributes/loop_match";
class Site{
    constructor(public start:number){}
    allows_unstable(name:string):boolean{return name==="thread_local"}
}
const pathSite=new Site(11) as Site & Span;
const span=new Site(15) as Site & Span;
const path={span:pathSite,to_string(){return "🦀::範例"}};
const handle={name:"診斷"} as DiagCtxtHandle<unknown>&{name:string};
const level="Error" as Level&string;
class Notes {
    count=0;
    clear(){this.count=0}
}
class Sink {
    children=new Notes();
    subdiagnostic(child:Note){if(child.kind==="help")this.children.count++}
    note(message:string){console.log(message)}
    emit(){console.log("help",this.children.count)}
    steal_non_err(_span:Label,_key:number){return null}
    create_err(item:FeatureGateError,at:Loc){
        this.children.clear();
        const value=item.into_diag(handle,level,at).deref_mut();
        console.log(value.span.primary_spans[0]===span?"attr":"path",value.messages[0][0]);
        return this;
    }
}
const sink=new Sink();
const flags={enabled(name:string):boolean{return name==="linkage"}};
const parser:AttributeParser={
    should_emit:ShouldEmit.ErrorsAndLints,
    sess:{opts:{unstable_opts:{ui_testing:true}},unstable_features:{is_nightly_build(){return true}},dcx(){return sink}},
    features(){return flags}
};
function run(value:AttributeStability){check_attribute_stability(parser,path,span,value)}
run(AttributeStability.Stable);
run(unstable("linkage"));
run(unstable("thread_local"));
run(unstable("rustc_attrs","一🦀","二"));
run(unstable("staged_api","獨立說明"));
run(unstable("doc_cfg"));
run(LoopMatchParser.STABILITY);
parser.should_emit=ShouldEmit.Nothing;
run(unstable("doc_cfg"));

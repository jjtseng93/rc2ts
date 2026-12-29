import {enabled_names,gate_unstable_abi} from "../output/rustc_ast_lowering/src/stability";
import {type Span,ExternAbi} from "../output/rustc_ast_lowering/src/stability.api";
import {type FeatureGateError,add_feature_diagnostics_for_issue} from "../output/rustc_session/src/diagnostics.features";
import {type DiagCtxtHandle,type Level,type Loc,type Note,type Span as Label} from "../output/rustc_session/src/diagnostics.gate";
import {find_feature_issue} from "../output/rustc_feature/src/lib.issues";
import {ACCEPTED_LANG_FEATURES} from "../output/rustc_feature/src/accepted";
import {REMOVED_LANG_FEATURES} from "../output/rustc_feature/src/removed";
import {UNSTABLE_LANG_FEATURES} from "../output/rustc_feature/src/unstable.features";
const dcx={name:"test"} as DiagCtxtHandle<unknown>&{name:string};
const level="Error" as Level & string;
const span={allows_unstable(feature:string):boolean{return feature==="abi_swift"}} as Span;
const features={enabled(feature:string){return feature==="abi_ptx"}};
class Sink{
    cancelled=0;
    emitted=0;
    created=0;
    notes=0;
    children={clear(){}};
    note(message:string){console.log(message)}
    subdiagnostic(value:Note){this.notes++;if(this.created===1)console.log(value.kind,value.message)}
    cancel(){this.cancelled++}
    emit(){this.emitted++}
    steal_non_err(at:Label,key:number){
        if(at!==span||key!==1)throw Error("stash");
        return this;
    }
    create_err(err:FeatureGateError,at:Loc){
        let state=err.into_diag(dcx,level,at).deref_mut();
        if(++this.created!==this.cancelled||state.span.primary_spans[0]!==span)throw Error("call order");
        if(this.created===1)console.log(state.code,state.messages[0][0],state.emitted_at.line);
        return this;
    }
}
const sink=new Sink();
const session={opts:{unstable_opts:{ui_testing:true}},unstable_features:{is_nightly_build(){return true}},dcx(){return sink}};
console.log(enabled_names(features,span).join(","));
for(const abi of ExternAbi.ALL_VARIANTS)gate_unstable_abi(session,features,span,abi);
console.log(sink.created,sink.emitted,sink.notes,sink.cancelled);
add_feature_diagnostics_for_issue(sink,session,"試驗🦀",{Library:null},true,null);
add_feature_diagnostics_for_issue(sink,session,"示例🦀",{Library:null},false,span);
console.log(sink.notes);
console.log(find_feature_issue(UNSTABLE_LANG_FEATURES[0].name,"Language")?.get(),
    find_feature_issue(ACCEPTED_LANG_FEATURES[0].name,"Language")?.get(),
    find_feature_issue(REMOVED_LANG_FEATURES[0].feature.name,"Language")?.get());

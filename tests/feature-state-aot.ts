import {Features,FeatureMethods,TRACK_FEATURE,UNSTABLE_LANG_FEATURES,INCOMPATIBLE_FEATURES,DEPENDENT_FEATURES} from "../output/rustc_feature/src/unstable";
import {enabled_names} from "../output/rustc_ast_lowering/src/stability";
import type {Span} from "../output/rustc_ast_lowering/src/stability.api";
import {AtomicRef,JsonWriter,MetricsFile} from "../src/host-usage";
const calls:string[]=[];
function track(feature:string){calls.push(feature)}
async function exercise(){
    const fn=AtomicRef.callback(track);
    const saved=TRACK_FEATURE.swap(fn);
    const f=Features.default();
    const span={allows_unstable(_feature:string):boolean{return false}} as Span;
    f.set_enabled_lang_feature({gate_name:"gca_adts",attr_sp:span,stable_since:null});
    f.set_enabled_lang_feature({gate_name:"abi_swift",attr_sp:span,stable_since:"1.67.0"});
    f.set_enabled_lib_feature({gate_name:"🦀_internal",attr_sp:span});
    const info=f.clone();
    const iter=info.enabled_features_iter_stable_order();
    const second=iter.clone();
    if(iter.next().value[0]!==second.next().value[0])throw Error("clone");
    if(!f.gca()||!FeatureMethods.abi_swift(info)||!f.internal("🦀_internal")||f.incomplete("🦀_internal"))throw Error("status");
    if(!enabled_names(info,span).includes("Swift"))throw Error("gate");
    if(TRACK_FEATURE.swap(saved)!==fn||!calls.includes("abi_swift"))throw Error("tracking");
    if(!Features.enabled_features(f).contains("abi_swift")||Features.enabled_lang_features(f).length!==2||
        Features.enabled_lib_features(f).length!==1||!UNSTABLE_LANG_FEATURES.length||!INCOMPATIBLE_FEATURES.length||!DEPENDENT_FEATURES.length)
      throw Error("feature tables");
    await info.dump_feature_usage_metrics("測試🦀.json").unwrap();
    const file=MetricsFile.create("u128.json");await file.open();
    try{
        await JsonWriter.to_writer(file,[0n,9007199254740993n,(1n<<128n)-1n]);
    }finally{await file.close()}
}
await exercise();

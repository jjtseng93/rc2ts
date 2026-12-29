import {UnstableFeatures as Flags,Features,find_feature_issue,ACCEPTED_LANG_FEATURES,
    REMOVED_LANG_FEATURES,UNSTABLE_LANG_FEATURES,is_builtin_attr_name,find_gated_cfg} from "../output/rustc_feature/src/lib";
import {UnstableFeatures as Projected} from "../output/rustc_feature/src/lib.values-UnstableFeatures";
import {Ok} from "../src/host-api";

const current=Flags.from_environment("測試🦀");
console.log(Flags.is_nightly_build(current),Flags.allow_unstable_compiler_flag(current,"試驗🧑‍💻"),
    Flags.allow_unstable_compiler_flag(current,"other"));
const injected=Projected.from_environment_value("測試🦀",Ok("-allow-unstable-compiler-flags= a, 試驗🧑‍💻 "));
console.log(Flags.is_nightly_build(injected),Flags.allow_unstable_compiler_flag(injected,"試驗🧑‍💻"));
const features=Features.default();
const gated=find_gated_cfg("overflow_checks");
if(!gated)throw Error("missing cfg gate");
console.log(gated[2](features),is_builtin_attr_name("cfg"));
for(const sym of [ACCEPTED_LANG_FEATURES[0].name,REMOVED_LANG_FEATURES[0].feature.name,UNSTABLE_LANG_FEATURES[0].name]){
    console.log(find_feature_issue(sym,"Language")?.get()??0);
}

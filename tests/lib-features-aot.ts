import {provide} from "../output/rustc_passes/src/lib_features";
import {type Providers,type TyCtxt,type Span,type Attribute,type Visitor,StabilityLevel} from "../output/rustc_passes/src/lib_features.api";
import {FeatureMethods,Features} from "../output/rustc_feature/src/unstable";
import {RustcVersion} from "../output/rustc_ast/src/attr/version";
import {UnstableReason} from "../output/rustc_attr_ir/src/stability";
const providers:Providers={};
provide(providers);
const flags=Features.default();
const span={} as Span;
const feature="😀";
const current={tag:StabilityLevel.Stable,since:{tag:"Current"},allowed_through_unstable_modules:null} as const;
const old={tag:StabilityLevel.Stable,since:{tag:"Version",Version:new RustcVersion(1,82,2)},allowed_through_unstable_modules:null} as const;
const unstable={tag:StabilityLevel.Unstable,old_name:null,internal:true,issue:null,reason:{tag:UnstableReason.None},implied_by:null} as const;
const attrs:Attribute[]=[
    {tag:0,payload:{tag:111,fields:{stability:{feature,level:old,promotable:true},span}}},
    {tag:0,payload:{tag:185,fields:{stability:{feature,level:current},span}}},
    {tag:0,payload:{tag:101,fields:{stability:{feature,level:unstable},span}}},
    {tag:0,payload:{tag:101,fields:{stability:{feature:"🌏",level:unstable},span}}},
    {tag:0,payload:{tag:185,fields:{stability:{feature:"🌏",level:{tag:StabilityLevel.Unstable,old_name:null,internal:false,issue:null,reason:{tag:UnstableReason.None},implied_by:null}},span}}},
    {tag:0,payload:{tag:185,fields:{stability:{feature:"🌏",level:current},span}}},
];
const tcx:TyCtxt={
    features(){return {staged_api(){return FeatureMethods.staged_api(flags)}}},
    dcx(){return {emit_err(err){console.log(err.code,err.message);return err}}},
    hir_walk_attributes(visitor:Visitor){for(const attr of attrs)visitor.visit_attribute(attr)}
};
console.log(providers.lib_features!(tcx,{tag:"LocalCrate"}).stability.size);
flags.set_enabled_lib_feature({gate_name:"staged_api",attr_sp:span});
console.log(providers.lib_features!(tcx,{tag:"LocalCrate"}).stability.size);

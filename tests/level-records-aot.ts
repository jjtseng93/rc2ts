import {RustcVersion} from "../output/rustc_ast/src/attr/version";
import {VERSION_PLACEHOLDER,Stability,ConstStability,PartialConstStability,StabilityLevel,UnstableReason,
  UnstableReasonImpl as reason,impl} from "../output/rustc_attr_ir/src/stability";
import {GeneratedAttrState} from "../output/rustc_attr_parsing/src/generated";
import type {Span} from "../output/rustc_attr_parsing/src/@generated";
import {impl as encode} from "../output/rustc_attr_ir/src/encode_cross_crate";
import {type Attribute,DocAttribute} from "../output/rustc_attr_parsing/src/generated.imports";

const actual:Stability={feature:"語🦀",level:{tag:StabilityLevel.Stable,since:{tag:"Version",Version:new RustcVersion(1,82,3)},allowed_through_unstable_modules:null}};
const value=ConstStability.unmarked(true,actual);
console.log(VERSION_PLACEHOLDER,Stability.is_stable(actual),Stability.is_internal(actual),Stability.is_unstable(actual),
    Stability.stable_since(actual)?.tag,ConstStability.is_const_stable(value),value.const_stable_indirect,value.feature,value.promotable);
const enabled:PartialConstStability={feature:"🎯",promotable:true,
    level:{tag:StabilityLevel.Unstable,issue:null,internal:true,old_name:null,implied_by:null,reason:reason.from_opt_reason("⚙️")}};
const other=ConstStability.from_partial(enabled,false);
console.log(PartialConstStability.is_const_stable(enabled),PartialConstStability.is_const_unstable(enabled),
    ConstStability.is_const_unstable(other),other.promotable,other.feature,other.const_stable_indirect,impl(other.level).is_internal(),
    impl(other.level).stable_since(),reason.to_opt_reason(reason.from_opt_reason("⚙️")),reason.from_opt_reason(null).tag,
    reason.to_opt_reason({tag:UnstableReason.Default}));


const s=new GeneratedAttrState();
const site={} as Span;
for(const tag of ["AutomaticallyDerived","CoverageOff","DocHidden","Inline","PreludeImport",
  "RustcConstUnstableDerived","RustcMain","RustcTrivialFieldReads"] as const){
  s.accept_generated_attr(site,{tag,data:undefined});
}
s.accept_generated_attr(site,{tag:"RustcTestMarker",data:"💡"});
const v:Attribute[]=[];
s.finalize_generated_attrs(v);
for(const row of v){
  const t=row.payload;
  console.log(typeof t==="number"?t:t.tag,encode(t).encode_cross_crate());
  if(typeof t!=="number"&&t.tag===20&&t.v0 instanceof DocAttribute)console.log(t.v0.hidden===site);
  if(typeof t!=="number"&&t.tag===111){
    const record=t.v0;
    if(typeof record==="object"&&"stability" in record){
      const stability=record.stability;
      if("issue" in stability.level)console.log(stability.feature,stability.level.issue?.get(),PartialConstStability.is_const_unstable(stability),reason.to_opt_reason(stability.level.reason));
    }
  }
  if(typeof t!=="number"&&t.tag===179)console.log(t.v0);
}

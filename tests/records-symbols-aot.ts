import {AttributeStability,BUILTIN_ATTRIBUTES,find_gated_cfg,is_builtin_attr_name} from "../output/rustc_feature/src/builtin_attrs";
import {Features} from "../output/rustc_feature/src/unstable.Features.methods";

const selected={ enabled(key:string){return key==="cfg_c_types"||key==="cfg_sanitizer_cfi";} };
for(const key of BUILTIN_ATTRIBUTES)console.log("attr",key,is_builtin_attr_name(key));
for(const key of ["overflow_checks","ub_checks","contract_checks","target_thread_local","target_has_atomic_load_store",
  "sanitize","version","relocation_model","sanitizer_cfi_generalize_pointers","sanitizer_cfi_normalize_integers",
  "fmt_debug","target_has_reliable_f16","target_has_reliable_f16_math","target_has_reliable_f16b",
  "target_has_reliable_f128","target_has_reliable_f128_math","target_has_threads","target_object_format",
  "target_c_char","target_c_short","target_c_int","target_c_long","target_c_longlong","target_c_float","target_c_double","未知🌱"]){
  const entry=find_gated_cfg(key);
  if(entry)console.log("gate",entry[0],entry[1],entry[2](selected));
  else console.log(key,entry,is_builtin_attr_name(key));
}
console.log(Features.cfg_c_types(selected),Features.cfg_overflow_checks(selected));
const unstable=AttributeStability.Unstable("符號🌿",["🍋","中文"]);
console.log(AttributeStability.Stable,unstable.tag,unstable.gate_name,unstable.notes[1]);

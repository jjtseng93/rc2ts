import { ACCEPTED_LANG_FEATURES } from "../output/rustc_feature/src/accepted";
import { REMOVED_LANG_FEATURES } from "../output/rustc_feature/src/removed";
import { to_nonzero } from "../output/rustc_feature/src/lib.Feature.to_nonzero";
for(const value of [null,0,1,123,4294967295])
  console.log("number",value,to_nonzero(value)?.get());
for(const feature of ACCEPTED_LANG_FEATURES)
  console.log("accepted",feature.name,feature.since,feature.issue?.get());
for(const {feature,reason,pull} of REMOVED_LANG_FEATURES)
  console.log("removed",feature.name,feature.since,feature.issue?.get(),pull?.get(),reason);

import {insert_outlives_clause as insert,RequiredClauses} from "../output/rustc_hir_analysis/src/outlives/utils";
import {Context,target,source,other,ignored,tuple} from "./type-folder-outlives-data";
const cx=new Context(),required:RequiredClauses<unknown>=RequiredClauses.default();
insert(cx,tuple.into(),target,1n,required);
insert(cx,source.into(),other,3n,required);
insert(cx,tuple.into(),ignored,5n,required);
insert(cx,tuple.into(),target,7n,required);
for(const entry of required.iter())console.log(entry.key.arg.kind().tag,entry.key.second.debug(),entry.value);

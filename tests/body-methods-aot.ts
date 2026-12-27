import {
  IntoQueryKey_K_for_K as identity, IntoQueryKey_LocalDefId_for_OwnerId as ownerLocal,
  IntoQueryKey_DefId_for_LocalDefId as localToDef, IntoQueryKey_DefId_for_OwnerId as ownerToDef,
  IntoQueryKey_DefId_for_ModId as modToDef, IntoQueryKey_DefId_for_LocalModId as moduleDef,
  IntoQueryKey_LocalDefId_for_LocalModId as moduleLocal
} from "../output/rustc_middle/src/query/into_query_key";
import type {DefId} from "../output/rustc_middle/src/query/@into_query_key";

const id={} as DefId;
let trace="";
const local={to_def_id(){trace+="L";return id;}};
const owner={def_id:local,to_def_id(){trace+="O";return id;}};
const mod={to_def_id(){trace+="M";return id;}};
const localMod={to_def_id(){trace+="D";return id;},into(){trace+="I";return local;}};
console.log(identity.into_query_key("文字🦀"),identity.into_query_key(owner)===owner);
console.log(ownerLocal.into_query_key(owner)===local,localToDef.into_query_key(local)===id);
console.log(ownerToDef.into_query_key(owner)===id,modToDef.into_query_key(mod)===id);
console.log(moduleDef.into_query_key(localMod)===id,moduleLocal.into_query_key(localMod)===local,trace);

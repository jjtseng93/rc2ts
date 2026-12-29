import {PartialRes,PerOwnerResolverData,MainDefinition,Reexport} from "../output/rustc_middle/src/middle/resolve";
import {DefKind,Failure,type Span,type DefId,type LocalDefId} from "../output/rustc_middle/src/middle/resolve.api";

const id={index:4,krate:0} as unknown as DefId;
const local={local_def_index:1} as unknown as LocalDefId;
const staticLifetime={tag:"Static"} as const;const data=PerOwnerResolverData.new(1,local);
data.label_res_map.set(8,3);
data.lifetimes_res_map.set(9,staticLifetime);
const value={tag:"Local",id:1} as const;const res=PartialRes.new(value);
const pending=PartialRes.with_unresolved_segments({tag:"Def",kind:DefKind.Mod,def_id:id},2);
const err=new Failure();const none=PartialRes.with_unresolved_segments(err,3);
const main=new MainDefinition({tag:"Def",kind:DefKind.Fn,def_id:id},false,{lo:0,hi:7} as unknown as Span);
if(main.opt_fn_def_id()!==id||Reexport.id({tag:"Glob",value:id})!==id||pending.full_res()!==null||
    res.expect_full_res()!==value||none.unresolved_segments()!==0||none.expect_full_res()!==err||
    data.get_lifetime_res(9)!==staticLifetime||data.get_label_res(8)!==3||data.extra_lifetime_params(3).length!==0)throw Error("resolution");
console.log("owner paths OK");

import {user_args_applied_to_ty_of_hir_id as query} from "../output/rustc_mir_build/src/thir/util";
import type {hir,ty,CanonicalUserType,TyCtxt,Ty,DefId,UserArgs} from "../output/rustc_mir_build/src/thir/@util";
import {DefKind} from "../output/rustc_hir/src/def.DefKind";

type Entry=CanonicalUserType<1>;
function verify(v:boolean){if(!v)throw Error("invalid canonical type or query key");}

export function runLookup(log:string[],node:"Adt"|"FnDef"|"Bool",tag:DefKind,entry:"None"|"TypeOf"|"Ty"){
  const key={} as hir.HirId;
  const old={} as DefId,next={} as DefId;
  const tcx:TyCtxt<1>={def_kind(id){verify(id===old);log.push("def_kind");return tag;}};
  const adt={did(){log.push("did");return next;}};
  const t:Ty<1>={kind(){log.push("kind");return node==="Adt"?{tag:node,v0:adt}:{tag:node,v0:null};}};
  const original:Entry={
    value:{kind:entry==="Ty"?{tag:entry,v0:t,v1:null}:{tag:"TypeOf",v0:old,v1:{} as UserArgs<1>},bounds:{} as Entry["value"]["bounds"]},
    max_universe:42,var_kinds:{} as Entry["var_kinds"],
  };
  const results:ty.TypeckResults<1>={
    user_provided_types(){log.push("table");return {get(id){verify(id===key);log.push("get");return entry==="None"?null:original;}};},
    node_type(id){verify(id===key);log.push("node_type");return t;}
  };
  const value=query(tcx,results,key);
  if(entry==="None"){verify(value===null);return;}
  if(!value)throw Error("missing result");
  verify(original!==value&&original.value!==value.value&&original.value.kind!==value.value.kind);
  verify(value.max_universe===42&&value.var_kinds===original.var_kinds&&value.value.bounds===original.value.bounds);
  const a=original.value.kind,b=value.value.kind;
  if(a.tag==="TypeOf"&&b.tag==="TypeOf"){
    verify(a.v0===old&&b.v0===(node==="Adt"?next:old)&&a.v1===b.v1);
  }else if(a.tag==="Ty"&&b.tag==="Ty")verify(a.v0===b.v0);
  else throw Error("changed variant");
  return old;
}

if(import.meta.main){
  const log:string[]=[];
  runLookup(log,"Adt",DefKind.Ctor,"TypeOf");
  runLookup(log,"Adt",DefKind.Fn,"Ty");
  runLookup(log,"FnDef",DefKind.Fn,"TypeOf");
  runLookup(log,"Bool",DefKind.Fn,"None");
  console.log(log.join(" "));
}

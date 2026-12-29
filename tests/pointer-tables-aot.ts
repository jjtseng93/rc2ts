import {Providers,TyCtxt} from "../output/rustc_middle/src/hooks";
import type {CrateNum} from "../output/rustc_span/src/def_id.types";

const original=Providers.default(),assigned=original.clone();
const c=new TyCtxt(assigned);
let key=0;
assigned.import_source_files.set((self,id)=>{if(self===c)key+=id;else key-=id});
assigned.save_dep_graph.set(self=>self.import_source_files(7 as CrateNum));
const copy=new TyCtxt(assigned.clone());
assigned.alloc_self_profile_query_strings.set(()=>{key++});
c.save_dep_graph();
console.log(key);
copy.save_dep_graph();
console.log(key);
c.alloc_self_profile_query_strings();
console.log(key);
try{copy.alloc_self_profile_query_strings()}catch{console.log("independent")}
try{new TyCtxt(original).save_dep_graph()}catch{console.log("unassigned")}

// Exercise every signature on the same table. Only the opaque inputs and
// outputs come from the host. The receiver, argument order and forwarding
// are checked on the actual generated methods.
import type {CacheEncoder, DefId, DefPathHash, DenseBitSet, ExpnHash, ExpnId,
    LocalDefId, StableCrateId, Ty, mir, ty} from "../output/rustc_middle/src/hooks.api";
const hash={} as ExpnHash,expn={} as ExpnId,def={} as DefId,path={} as DefPathHash;
const crate={} as StableCrateId,local={} as LocalDefId,encoder={} as CacheEncoder;
const tyValue={} as Ty,scalar={} as ty.ScalarInt,instance={} as ty.Instance,env={} as ty.TypingEnv;
const blocks={} as DenseBitSet<mir.BasicBlock>,constant={} as mir.ConstValue;
function body<T>():mir.Body<T>{return {} as mir.Body<T>}
const value=body();
let calls=0;
assigned.try_destructure_mir_constant_for_user_output.set((self,v,ty)=>{
    if(self===c&&v===constant&&ty===tyValue)calls++;
    return null;
});
assigned.const_caller_location.set((self,file,line,col)=>{
    if(self===c&&file==="前端🦀.rs"&&line===4&&col===9)calls++;
    return constant;
});
assigned.expn_hash_to_expn_id.set((self,n,i,h)=>{
    if(self===c&&n===3&&i===11&&h===hash)calls++;
    return expn;
});
assigned.def_path_hash_to_def_id_extern.set((self,h,id)=>{
    if(self===c&&h===path&&id===crate)calls++;
    return def;
});
assigned.should_codegen_locally.set((self,i)=>self===c&&i===instance);
assigned.verify_query_key_hashes.set(self=>{if(self===c)calls++});
assigned.validate_scalar_in_layout.set((self,s,t)=>self===c&&s===scalar&&t===tyValue);
assigned.build_mir_inner_impl.set(<T>(self:TyCtxt<T>,d:LocalDefId)=>{
    if(self===c&&d===local)calls++;
    return body<T>();
});
assigned.encode_query_values.set((self,e)=>{if(self===c&&e===encoder)calls++});
assigned.find_noop_landing_pads_for_instance.set((self,b,i,t)=>{
    if(self===c&&b===value&&i===instance&&t===env)calls++;
    return blocks;
});
assigned.mir_pretty_extra_data.set((self,b)=>{
    if(self===c&&b===value)calls++;
    return null;
});
const v=c.const_caller_location("前端🦀.rs",4,9);
console.log(c.try_destructure_mir_constant_for_user_output(v,tyValue)===null,
    c.expn_hash_to_expn_id(3 as CrateNum,11,hash)===expn,c.def_path_hash_to_def_id_extern(path,crate)===def,
    c.should_codegen_locally(instance),c.validate_scalar_in_layout(scalar,tyValue));
c.verify_query_key_hashes();
c.build_mir_inner_impl(local);
c.encode_query_values(encoder);
console.log(c.find_noop_landing_pads_for_instance(value,instance,env)===blocks,c.mir_pretty_extra_data(value)===null,calls);

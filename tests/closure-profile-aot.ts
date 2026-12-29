import {mkdirSync,renameSync} from "node:fs";
import {dump_closure_profile} from "../output/rustc_monomorphize/src/util";
import {LocalDefIdMap,type ClosureSizeProfileData} from "../output/rustc_monomorphize/src/util.api";
import type {Ty,Interner,AliasTy,ConstKind} from "../output/rustc_type_ir/src/fold.rigidInputs";
import type {RigidnessFolder} from "../output/rustc_type_ir/src/fold.rigid";
class Term{
 readonly kind={tag:"Opaque" as const};
 constructor(readonly nested?:Interner["Const"]){}
 fold_with(f:RigidnessFolder<Interner>):Term{
    return this.nested?new Term(f.fold_const(this.nested)):this;
 }
}
class Flags{
 constructor(readonly is_rigid:0|1){}
 has_non_rigid_aliases(){return this.is_rigid===1}
 has_rigid_aliases(){return this.is_rigid===0}
 has_type_flags(){return true}
 has_opaque_types(){return true}
}
class Value extends Flags{
 constructor(rigid:0|1,readonly alias_ty:AliasTy<Interner>){super(rigid)}
 fold_with(f:RigidnessFolder<Interner>){return f.fold_ty(this)}
 super_fold_with(){return this}
 kind(){return {tag:"Alias" as const,is_rigid:this.is_rigid,alias_ty:this.alias_ty}}
}
class Constant extends Flags{
 constructor(readonly data:ConstKind<Interner>){super(data.is_rigid)}
 fold_with(f:RigidnessFolder<Interner>){return f.fold_const(this)}
 super_fold_with(){return this}
 kind(){return this.data}
}
class Factory{
 new_alias(_cx:Interner,is_rigid:0|1,alias_ty:AliasTy<Interner>){return new Value(is_rigid,alias_ty)}
}
class Debug{
 constructor(readonly text:string){}
 debug(){return this.text}
}
const inner=new Term();
const alias=new Constant({tag:"Alias",is_rigid:0,alias_const:inner});
const before=new Value(1,new Term()),after=new Value(0,new Term(alias));
class Layout{
 constructor(readonly n:bigint){}
 get size(){return this}
 bytes(){return this.n}
}
class Context{
 declare readonly Ty:Interner["Ty"];
 declare readonly Const:Interner["Const"];
 declare readonly Clauses:Interner["Clauses"];
 readonly types={Ty:new Factory()};
 readonly closure_size_eval=new LocalDefIdMap<ClosureSizeProfileData>();
 failure=false;
 mk_ct_from_kind(kind:ConstKind<Interner>){return new Constant(kind)}
 typeck(){return this}
 instantiate_and_normalize_erasing_regions(args:string,env:{typing_mode:readonly unknown[]},bound:{value:Ty<Interner>}){
    if(args!=="args"||env.typing_mode[0]!=="Codegen"||bound.value.has_rigid_aliases())throw Error("normalization");
    const kind=bound.value.kind();
    if(kind.tag==="Alias"&&kind.alias_ty instanceof Term&&kind.alias_ty.nested){
       const c=kind.alias_ty.nested.kind();
       if(c.tag!=="Alias"||c.is_rigid!==1||c.alias_const!==inner)throw Error("const");
    }
    return bound.value;
 }
 layout_of(input:{value:Ty<Interner>}){
    const prev=input.value===before;
    if(this.failure&&prev)return {ok:false as const,value:undefined,error:new Debug("BadLayout")};
    const n=prev?32n:8n;
    return {ok:true as const,value:new Layout(n),error:undefined};
 }
 def_span(){return {lo:1,hi:3}}
 get sess(){return this}
 source_map(){return this}
 span_to_diagnostic_string(){return "程式 🦀.rs:3:1"}
 span_to_lines(){
   if(this.failure)return {ok:false as const,value:undefined,error:new Debug('bad "line"')};
   return {ok:true as const,value:{lines:this},error:undefined};
 }
 first(){return new Debug("Some(start)")}
 last(){return new Debug("Some(end)")}
}
const cx=new Context(),local={local_def_index:1},instance={args:"args",def_id(){return {expect_local(){return local}}}};
await dump_closure_profile<string>(cx,instance);
cx.closure_size_eval.insert(local,{before_feature_tys:before,after_feature_tys:after});
await dump_closure_profile<string>(cx,instance);
cx.failure=true;
await dump_closure_profile<string>(cx,instance);
const file="closure_profile_"+process.pid+".csv";
await Promise.try(renameSync,file,file+".saved");
await Promise.try(mkdirSync,file);
await dump_closure_profile<string>(cx,instance);
console.log(process.pid);

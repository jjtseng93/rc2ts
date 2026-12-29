import {implValTreeKind,fmtConstKind,fmtInferConst,implAliasConstKind,implAliasConst,stable_hash,ConstVid,type ConstKind,type InferConst,type ValTreeKind} from "../output/rustc_type_ir/src/const_kind"
import {Kinds,type AliasTermKind,type Interner,type fmt} from "../output/rustc_type_ir/src/const_kind.api"
import {Alias} from "../output/rustc_type_ir/src/ty/alias"
class Value<K extends string> {
 constructor(readonly rust_type:K,readonly id:number){}
 debug(f:fmt.Formatter){return f.write_str("🦀"+this.id)}
 into(){return this.id}
}
class Cx {
 log="";
 write_str(s:string):fmt.Result{this.log+=s;return {ok:true,value:undefined}}
 write_u32(n:number){this.log+="."+n}
 stable_hash_controls(){return 0}
 debug_assert_alias_term_args_compatible(kind:AliasTermKind<Interner>,args:fmt.Debug){this.log+=":"+kind.tag}
 is_direct_const(k:import("../output/rustc_type_ir/src/const_kind").AliasConstKind<Interner>){return k.tag==="Free"}
 def_span(n:number){return BigInt(n)}
 type_of(n:number){return {instantiate(cx:Cx,args:fmt.Debug){return {skip_norm_wip(){return {n}}}}}}
 declare GenericArgs:fmt.Debug
 declare ParamConst:fmt.Debug
 declare ValueConst:fmt.Debug
 declare ExprConst:fmt.Debug
 declare ErrorGuaranteed:object
 declare Ty:{n:number}
 declare ScalarInt:fmt.Debug
 declare Consts:fmt.Debug
 declare ValTree:object
 declare Span:bigint
 declare DefId:number
 declare TraitAssocConstId:Value<"TraitAssocConstId">
 declare InherentAssocConstId:Value<"InherentAssocConstId">
 declare FreeConstAliasId:Value<"FreeConstAliasId">
 declare AnonConstId:Value<"AnonConstId">
 declare TraitAssocTyId:object
 declare InherentAssocTyId:object
 declare OpaqueTyId:object
 declare FreeTyAliasId:object
}
const cx=new Cx(),k=new Kinds<Cx>(),a=implAliasConst<Cx>(),b=implAliasConstKind<Cx>(),v=implValTreeKind<Cx>();
const args=new Value("Args",8),id=new Value("InherentAssocConstId",2);
const rigid=0 as const;
for(const x of [k.Projection(new Value("TraitAssocConstId",1)),k.Free(new Value("FreeConstAliasId",4)),k.InherentImpl(id),k.Anon(new Value("AnonConstId",5)),k.InherentSelf(id)]){
 const alias=a.new(cx,x,args);
 const y=Alias.kind<Cx,typeof x>(alias,cx)
 cx.log+=" "+y.tag+" "+b.is_direct_const(y,cx)+" "+b.def_span(y,cx);
 if(x.tag!=="InherentSelf")cx.log+=" "+a.type_of(alias,cx).skip_norm_wip().n;
 fmtConstKind<Cx>({tag:"Alias",Alias:[rigid,alias]},cx)
}
const leaf:ValTreeKind<Cx>={tag:"Leaf",tree:args},branch:ValTreeKind<Cx>={tag:"Branch",tree:args};
v.to_leaf(leaf).debug(cx);v.to_branch(branch).debug(cx);
console.log(cx.log,v.try_to_leaf(branch),v.try_to_branch(leaf));cx.log=""
const f:InferConst={tag:"Fresh",n:23},i:InferConst={tag:"Var",n:ConstVid.from_u32(3)};
fmtInferConst(f,cx);fmtInferConst(i,cx);stable_hash(f,cx,cx);
for(const r of [{tag:"Infer",Infer:[i]},{tag:"Error",Error:[{}]},{tag:"Param",Param:[args]},{tag:"Bound",Bound:[{tag:1},args]}] as ConstKind<Cx>[])fmtConstKind<Cx>(r,cx);
console.log(cx.log)
try{v.to_branch(leaf)}catch(e){console.log(String(e))}
try{stable_hash(i,cx,cx)}catch(e){console.log(String(e))}

import {definition} from "./expansion-bridge";
import {variants} from "./record-fields";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import type {aliasArms} from "./const-alias-arms";
import type {RecordIndex} from "./record-index";
import type {Fields} from "./hash-matches";

// The actual Alias record and its existing private unit key are used by
// the constructor. Keep typed alias ids on their original Copy brand.
export function constInputs(ctx:RecordIndex,a:ReturnType<typeof aliasArms>,data:string,debug:boolean,
  fields:Fields,trees:string[],scalars:string[],capture:string){
  const s=ctx.scope;
  const scope=definition(s,"AliasConst","type","rustc_type_ir::ty::alias");
  const cx=definition(s,"Interner","trait","rustc_type_ir::interner");
  signature(scope,"pub type AliasConst<I>=Alias<I,AliasConstKind<I>>;");
  signature(scope,"#[derive_where(Clone,Copy,Hash,PartialEq,Debug;I:Interner,K)]");
  signature(scope,`pub struct Alias<I:Interner,K>{pub kind:K,pub args:I::GenericArgs,
    #[derive_where(skip(Debug))] #[type_visitable(ignore)] #[type_foldable(identity)] #[lift(identity)]
    pub(crate)_use_alias_new_instead:(),}`);
  const alias=ctx.load(scope);
  // During a cycle the module loader returns "" for an active alias.
  // The link and the actual Alias import still require its final output.
  need(alias===""||alias?.includes("readonly [_use_alias_new_instead]: void")&&
    alias.includes("export type AliasConst<I extends Interner> = Alias<I, AliasConstKind<I>>;"),"checked alias record");
  ctx.link(scope);
  const stable=definition(s,"StableHash","trait","rustc_data_structures::stable_hash");
  definition(s,"StableHashCtxt","trait",stable.id);
  const hasher=s.find(["StableHasher"]);
  need(hasher?.owner.registry&&hasher.fixedAlias&&hasher.owner.id==="rustc_stable_hash::hashers"&&
    hasher.name==="StableSipHasher128","stable hasher alias");
  signature(stable,"pub trait StableHash{fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher);}");
  signature(stable,"fn stable_hash_controls(&self)->StableHashControls;");
  signature(stable,"fn stable_hash<Hcx>(&self,_:&mut Hcx,hasher:&mut StableHasher){hasher.$write_ty_method(*self);}");
  signature(stable,"impl_stable_traits_for_int!(u32,write_u32);");
  signature(cx,"fn debug_assert_alias_term_args_compatible(self,term_kind:AliasTermKind<Self>,args:Self::GenericArgs,);");
  signature(cx,"fn is_direct_const(self,alias:ty::AliasConstKind<Self>)->bool;");
  signature(cx,"fn def_span(self,def_id:Self::DefId)->Self::Span;");
  signature(cx,"fn type_of(self,def_id:Self::DefId)->ty::EarlyBinder<Self,Self::Ty>;");
  const rigid=definition(s,"ty::IsRigid","enum","rustc_type_ir::ty_kind").source().items.get("IsRigid");
  need(rigid?.vis==="pub"&&rigid.attrs.some(d=>d[0]==="derive"&&d.includes("Debug")),"derived rigidity Debug");
  const choices=[...variants(rigid.row.slice(rigid.row.indexOf("{")+1,-1))];
  need(choices.length&&choices.every(([,v])=>!v.tuple&&!v.fields),"unit debug labels");
  const binder=definition(s,"ty::BoundConst","struct","rustc_type_ir::binder");
  definition(s,"ty::PlaceholderConst","type",binder.id);
  signature(binder,"pub type PlaceholderConst<I>=ty::Placeholder<I,BoundConst<I>>;");
  signature(binder,"pub fn instantiate<A>(self,cx:I,args:A)->Unnormalized<I,T>");
  signature(definition(s,"ty::Unnormalized","struct","rustc_type_ir::unnormalized"),"pub fn skip_norm_wip(self)->T{self.value}");
  need(s.find(["crate","AliasConstKind"])?.owner===s,"same alias re-export");
  const brand=ctx.typeImport(s,["crate","AliasConstKind"],true);
  const spec=ctx.relative(scope),base=spec.replace(/[^/]+$/,"@$&");
  const tags=(ks:string[])=>ks.map(k=>k+':"'+k+'"').join(",");
  const cases=[...fields].map(([k,v])=>
    '    if(self.tag==="'+k+'")return arms.'+k+'('+v.map((_,i)=>'self.'+k+'['+i+']').join(", ")+')');
  const outputs=[...a.outputs],keys=[...a.fields];
  ctx.provide(s,"api",`import type * as source from "${ctx.relative(s)}"
import type {AliasConst as Record} from "${spec}"
import type {Interner as Base,_use_alias_new_instead as Unit} from "${base}"
import type {AliasConstKind as Brand} from "${brand}"
import {from} from "${a.path}"
import {debug_fmt as fmt,write_debug} from "@rc2ts/collections"
import type {Arms} from "@rc2ts/host"
export {debug_fmt as fmt,write_debug as write} from "@rc2ts/collections"
export {Some,None,type Option,type Result} from "@rc2ts/compat"
export type {BoundVarIndexKind} from "${data}"
import type {BoundVarIndexKind} from "${data}"
export const _use_alias_new_instead:typeof Unit=Symbol() as typeof Unit
export const debug_assertions=${debug}
export interface StableHashCtxt {stable_hash_controls():unknown}
export interface StableHasher {write_u32(value:number):void}
export type Eq<T>={readonly Eq:T}
export interface Id<N,T=unknown> extends fmt.Debug {readonly rust_type:N;into():T}
interface Binder<I extends Interner>{instantiate(cx:I,args:I["GenericArgs"]):ty.Unnormalized<I,I["Ty"]>}
export interface Interner extends Base {
    readonly GenericArgs:fmt.Debug
    ParamConst:fmt.Debug
    ValueConst:fmt.Debug
    ExprConst:fmt.Debug
    ErrorGuaranteed:object
    Ty:object
    ScalarInt:fmt.Debug
    Consts:fmt.Debug
    ValTree:object
    Span:unknown
    DefId:unknown
${a.associate.map(t=>'    '+t+':Id<"'+t+'",this["DefId"]>').join("\n")}
    debug_assert_alias_term_args_compatible(kind:AliasTermKind<this>,args:this["GenericArgs"]):void
    is_direct_const(kind:source.AliasConstKind<this>):boolean
    def_span(id:this["DefId"]):this["Span"]
    type_of(id:this["DefId"]):Binder<this>
}
export type AliasConst<I extends Interner>=Record<I>&{kind:source.AliasConstKind<I>}
export type AliasKind<I extends Interner,T>=Brand<I>&{into():AliasTermKind<I>}&{[K in keyof T]:{tag:K}&T[K]}[keyof T]
export const AliasConstKind={${tags([...a.fields.keys()])}} as const
export const ty={AliasConstKind}
export namespace ty{
    export type AliasConstKind<I extends Interner>=source.AliasConstKind<I>
    export type Unnormalized<I,T>={skip_norm_wip():T}
    export type BoundConst<I>=fmt.Debug&{readonly interner?:I}
    export type PlaceholderConst<I>=fmt.Debug&{readonly interner?:I}
    export type IsRigid=${choices.map((_,i)=>i).join("|")}
    export type AliasConst<I extends Interner>=Record<I>&{kind:source.AliasConstKind<I>}
}
function into<I extends Interner>(this:source.AliasConstKind<I>){return from<I>(this)}
export function alias<I extends Interner>(f:fmt.Formatter,message:string,rigid:ty.IsRigid,value:AliasConst<I>){
    const first=f.write_str(message.slice(0,message.indexOf("{")))
    if(!first.ok)return first
    const debug=f.write_str([${choices.map(([k])=>JSON.stringify(k)).join(",")}][rigid])
    if(!debug.ok)return debug
    const separator=f.write_str(message.slice(message.indexOf("}")+1,message.indexOf("{${capture}:?}")))
    if(!separator.ok)return separator
    const start=f.write_str("Alias { kind: "+value.kind.tag+" { def_id: ")
    return start.ok?write_debug(f,"{:?} }, args: {:?} })",value.kind.def_id,value.args):start
}
export type Variant<T>={[K in keyof T]:{tag:K}&{[P in K]:T[K]}}[keyof T] & {readonly $shape?:T}
export type Scalar<T>={[K in keyof T]:T[K] extends [infer X]?{tag:K;n:X}:{tag:K}}[keyof T]
export type Cases<T>={[K in keyof T]:T[K] extends [infer X]?{tag:K;tree:X}:{tag:K}}[keyof T]
export const ValTreeKind={${tags(trees)}} as const
export const InferConst={${tags(scalars)}} as const
export function panic<I extends Interner>(message:string,v:source.ValTreeKind<I>):never{
    let text=message.slice(0,-4)+v.tag+"(";
    const r=v.tree.debug({write_str(s){text+=s;return {ok:true,value:undefined}}});
    if(!r.ok)throw r.error
    throw Error(text+")")
}
export type AliasTermKind<I extends Interner>=
${outputs.map(([k,t])=>'    | {tag:"'+k+'";def_id:I["'+t+'"]}').join("\n")}
export const AliasTermKind={
${outputs.map(([k,t])=>'    '+k+'<T extends Id<"'+t+'">>({def_id}:{def_id:T}){return {tag:"'+k+'",def_id} as const},').join("\n")}
}
export class Kinds<I extends Interner>{
${keys.map(([k,t])=>'    '+k+'(def_id:I["'+t+'"]){return {tag:"'+k+'",def_id,into} as source.AliasConstKind<I>}').join("\n")}
}
export function match<I extends Interner,T>(self:source.ConstKind<I>,arms:Arms<source.ConstKind<I>,T>):T{
${cases.join("\n")}
    throw TypeError("invalid constant variant")
}
export type u32=number
export const u32={stable_hash(i:number,_hcx:StableHashCtxt,hasher:StableHasher){hasher.write_u32(i)}}
`);
}

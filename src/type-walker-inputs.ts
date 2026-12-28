// A generic argument is a canonical handle, so the small-set backend
// uses identity. Check both new() and insert() before projecting it.
import {smallVectorInputs} from "./component-types";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {decl,formals} from "./receiver-types";
import {variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function walkerTypes(ctx:RecordIndex){
  const s=ctx.scope;
  smallVectorInputs(s,["SmallVec","smallvec"]);
  const set=definition(s,"SsoHashSet","struct","rustc_data_structures::sso::set");
  signature(set,"pub fn new()->Self{Self{map:SsoHashMap::new()}}");
  signature(set,"pub fn insert(&mut self,elem:T)->bool{self.map.insert(elem,()).is_none()}");
  need(s.primitive("usize")&&["Iterator","Option","Some","None","unimplemented"].every(k=>s.prelude(k)&&!s.macro([k])),"walking prelude");
  const interner=definition(s,"Interner","trait","rustc_type_ir::interner");
  for(const key of ["Ty","Tys","GenericArg","GenericArgs","Term","BoundExistentialPredicates"])
    signature(interner,"type "+key+":"+key+"<Self>;");
  signature(interner,"type Pat:Copy+Debug+Hash+Eq+Debug+Relate<Self>+Flags+IntoKind<Kind=ty::PatternKind<Self>>;");
  signature(interner,"type PatList:Copy+Debug+Hash+Default+Eq+TypeVisitable<Self>+SliceLike<Item=Self::Pat>;");
  const ih=definition(s,"ty::inherent::IntoKind","trait","rustc_type_ir::inherent");
  for(const text of [
    "pub trait IntoKind{type Kind;fn kind(self)->Self::Kind;}",
    "pub trait Ty<I:Interner<Ty=Self>>:Copy+Debug+Hash+Eq+Into<I::GenericArg>+Into<I::Term>+IntoKind<Kind=ty::TyKind<I>>",
    "pub trait GenericArg<I:Interner<GenericArg=Self>>:Copy+Debug+Hash+Eq+IntoKind<Kind=ty::GenericArgKind<I>>+TypeVisitable<I>+Relate<I>+From<I::Ty>+From<Region<I>>+From<Const<I>>+From<I::Term>",
    "pub trait Term<I:Interner<Term=Self>>:Copy+Debug+Hash+Eq+IntoKind<Kind=ty::TermKind<I>>",
    "pub trait BoundExistentialPredicates<I:Interner>:Copy+Debug+Hash+Eq+Relate<I>+SliceLike<Item=ty::Binder<I,ty::ExistentialPredicate<I>>>",
    "pub trait Tys<I:Interner<Tys=Self>>:Copy+Debug+Hash+Eq+SliceLike<Item=I::Ty>",
    "pub trait GenericArgs<I:Interner<GenericArgs=Self>>:Copy+Debug+Hash+Eq+SliceLike<Item=I::GenericArg>",
    "fn ty(self)->I::Ty;","fn args(self)->I::GenericArgs;","fn iter(self)->Self::IntoIter;",
  ])signature(ih,text);
  const binder=definition(s,"ty::Binder","struct","rustc_type_ir::binder");
  signature(binder,"pub fn skip_binder(self)->T{self.value}");
  signature(binder,"pub fn no_bound_vars(self)->Option<T> where T:TypeVisitable<I>,{if self.value.has_escaping_bound_vars(){None}else{Some(self.skip_binder())}}");
  const pred=definition(s,"ty::ExistentialPredicate","enum","rustc_type_ir::predicate");
  signature(pred,"pub enum ExistentialPredicate<I:Interner>{Trait(ExistentialTraitRef<I>),Projection(ExistentialProjection<I>),AutoTrait(I::TraitId),}");
  signature(pred,"pub struct ExistentialTraitRef<I:Interner>{pub def_id:I::TraitId,pub args:I::GenericArgs,");
  signature(pred,"pub struct ExistentialProjection<I:Interner>{pub def_id:I::TraitAssocTermId,pub args:I::GenericArgs,pub term:I::Term,");
  signature(definition(s,"ty::GenericArgKind","enum","rustc_type_ir::generic_arg"),
    "pub enum GenericArgKind<I:Interner>{Lifetime(Region<I>),Type(I::Ty),Const(Const<I>),}");
  signature(definition(s,"ty::TermKind","enum","rustc_type_ir::term_kind"),"pub enum TermKind<I:Interner>{Ty(I::Ty),Const(Const<I>),}");
  signature(definition(s,"ty::PatternKind","enum","rustc_type_ir::pattern"),
    "pub enum PatternKind<I:Interner>{Range{start:Const<I>,end:Const<I>},Or(I::PatList),NotNull,}");
  const alias=definition(s,"ty::AliasTy","type","rustc_type_ir::ty::alias");
  signature(alias,"pub type AliasTy<I>=Alias<I,AliasTyKind<I>>;");
  signature(alias,"pub type AliasConst<I>=Alias<I,AliasConstKind<I>>;");
  signature(alias,"pub struct Alias<I:Interner,K>{pub kind:K,pub args:I::GenericArgs,");
  const kinds=definition(s,"ty::TyKind","enum","rustc_type_ir::ty_kind");
  signature(kinds,"pub struct FnSigTys<I:Interner>{pub inputs_and_output:I::Tys,}");
  signature(kinds,"pub struct UnsafeBinderInner<I:Interner>(ty::Binder<I,I::Ty>);");
  signature(kinds,"impl<I:Interner>Deref for UnsafeBinderInner<I>{type Target=ty::Binder<I,I::Ty>;fn deref(&self)->&Self::Target{&self.0}}");
  signature(definition(s,"ty::Const","struct","rustc_type_ir::sty::consts"),"pub fn kind(self)->ConstKind<I>{*self.0.get()}");
  const consts=definition(s,"ty::ConstKind","enum","rustc_type_ir::const_kind");
  function fields(row:Row){return variants(row.slice(row.indexOf("{")+1,-1))}
  const ty=fields(kinds.source().items.get("TyKind")!.row),ct=fields(consts.source().items.get("ConstKind")!.row);
  signature(interner.parent?.(),"pub use TyKind::*;");
  for(const key of ty.keys()){
    const v=s.variant(["ty",key]);
    if(v){need(v.owner===kinds&&v.name==="TyKind"&&v.variant===key,"type variant "+key);continue;}
    // A braced struct with the same name occupies the type namespace
    // without a value constructor. The pattern uses the enum glob.
    const b=s.find(["ty",key]);
    need(b?.kind==="struct"&&b.name===key&&b.owner.local&&decl(b).row[formals(b).end]==="{"&&
      s.variant(["ty","TyKind",key])?.owner===kinds,"type namespace "+key);
  }
  const t=[...ty.keys()],c=[...ct.keys()];
  const indices=(names:string,list=t)=>names.split(" ").map(key=>{
    const i=list.indexOf(key);need(i>=0,"unknown variant "+key);return i;
  }).join("|");
  ctx.provide(s,"api",`import {BorrowedRows as Rows,MappedRows,FlatRows} from "@rc2ts/collections"
export {Rows,MappedRows,FlatRows}
export {InlineVec as SmallVec,singleVec as smallvec,InternedSet as SsoHashSet} from "@rc2ts/collections"
export {Option,Some,None,type usize,unimplemented} from "@rc2ts/compat"
export {debug} from "@rc2ts/linked"
export interface Interner{
    readonly GenericArg:GenericArg<this>
    readonly Pat:Pattern<this>
}
export namespace ty{
    export const ${t.map((k,i)=>k+"="+i).join(",")}
    export const GenericArgKind={Lifetime:0,Type:1,Const:2} as const
    export const ConstKind={${c.map((k,i)=>k+":"+i).join(",")}} as const
    export const PatternKind={Range:0,Or:1,NotNull:2} as const
    export const TermKind={Ty:0,Const:1} as const
    export const ExistentialPredicate={Trait:0,Projection:1,AutoTrait:2} as const
}
export interface GenericArg<I extends Interner>{kind():{tag:0;ty:null;lt:Lifetime<I>;ct:null}|{tag:1;ty:Ty<I>;lt:null;ct:null}|{tag:2;ty:null;lt:null;ct:Const<I>}}
interface Lifetime<I extends Interner>{into():I["GenericArg"]}
export interface Ty<I extends Interner> extends Lifetime<I>{kind():TyKind<I>}
export interface Const<I extends Interner> extends Lifetime<I>{kind():ConstKind<I>}
export interface Pattern<I extends Interner>{kind():{tag:0;start:Const<I>;end:Const<I>}|{tag:1;pats:{iter():readonly I["Pat"][]}}|{tag:2}}
export interface Term<I extends Interner>{kind():{tag:0;ty:Ty<I>}|{tag:1;ct:Const<I>}}
interface Binder<T>{skip_binder():T}
type Args<I extends Interner>=Rows<I["GenericArg"]>
export type Predicate<I extends Interner>={tag:0;tr:{args:Args<I>};id:null;args:null;term:null}|{tag:1;tr:null;id:null;args:Args<I>;term:Term<I>}|{tag:2;tr:null;id:unknown;args:null;term:null}
export type TyKind<I extends Interner>=
 |{tag:${indices("Bool Char Int Uint Float Foreign Str Never View Param Bound Placeholder Infer Error")};data?:unknown}
 |{tag:${indices("Pat")};ty:Ty<I>;pat:I["Pat"]}
 |{tag:${indices("Array")};ty:Ty<I>;len:Const<I>}
 |{tag:${indices("Slice RawPtr")};ty:Ty<I>}
 |{tag:${indices("Ref")};lt:Lifetime<I>;ty:Ty<I>}
 |{tag:${indices("Alias")};alias_ty:{args:Args<I>}}
 |{tag:${indices("Dynamic")};obj:FlatRows<Binder<Predicate<I>>>;lt:Lifetime<I>}
 |{tag:${indices("Adt Closure CoroutineClosure Coroutine CoroutineWitness")};args:Args<I>}
 |{tag:${indices("FnDef")};args:{no_bound_vars():{unwrap():Args<I>}}}
 |{tag:${indices("Tuple")};ts:MappedRows<Ty<I>>}
 |{tag:${indices("FnPtr")};sig_tys:Binder<{inputs_and_output:MappedRows<Ty<I>>}>}
 |{tag:${indices("UnsafeBinder")};bound_ty:Binder<Ty<I>>}
export type ConstKind<I extends Interner>=
 |{tag:${indices("Param Infer Bound Placeholder Error",c)};data?:unknown}
 |{tag:${indices("Value",c)};cv:{ty():Ty<I>}}
 |{tag:${indices("Expr",c)};expr:{args():Args<I>}}
 |{tag:${indices("Alias",c)};ct:{args:Args<I>}}

export function map<T,U>(v:T|null,f:(t:T)=>U){return v===null?null:f(v)}
`);
  return {ty:{path:"ty",variants:ty},ct:{path:"ty::ConstKind",variants:ct},api:ctx.relative(s,"api")};
}

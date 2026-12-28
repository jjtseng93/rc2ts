import {basename} from "node:path";
// A kind with one typed id per variant. Carry the actual id through
// construction. The private unit field has only one possible value.
import {bind,print,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function termConstructor(ctx:RecordIndex,owner:RecordScope,terms:string,ids:Set<string>,debug:boolean){
  const alias=definition(owner,"AliasTerm","type","rustc_type_ir::ty::alias");
  const cx=definition(owner,"Interner","trait","rustc_type_ir::interner");
  signature(owner,"use crate::{self as ty,AliasTerm,Const,Interner};");
  signature(alias,"pub struct Alias<I:Interner,K>{pub kind:K,pub args:I::GenericArgs,#[derive_where(skip(Debug))] #[type_visitable(ignore)] #[type_foldable(identity)] #[lift(identity)] pub(crate)_use_alias_new_instead:(),}");
  signature(cx,"fn debug_assert_alias_term_args_compatible(self,term_kind:AliasTermKind<Self>,args:Self::GenericArgs,);");
  const d=owner.source().items.get("AliasTermKind");
  need(d&&d.attrs.some(a=>bind(a,"derive_where(Clone,Copy,PartialEq,Eq,Hash,Debug;I:Interner)")),"term debug derive");
  const candidates=[];
  for(const {row} of owner.source().implementations){
    const start=row.indexOf("{"),head=row.slice(0,start+1);
    if(!bind(head.slice(0,-1),"impl<I:Interner>AliasTerm<I>"))continue;
    for(const method of members(row,start)){
      const a=bind(method.row,`pub fn new_from_args(@interner:I,kind:AliasTermKind<I>,args:I::GenericArgs,)->AliasTerm<I>{
        if cfg!(debug_assertions){@interner.debug_assert_alias_term_args_compatible(kind,args);}
        AliasTerm{kind,args,_use_alias_new_instead:()}
      }`);
      if(a)candidates.push({head,a,row:method.row});
    }
  }
  need(candidates.length===1,"alias term constructor");
  const [{head,a,row}]=candidates;
  const input=ctx.inputs(owner,`import type { AliasTermKind } from "./${basename(owner.file,".rs")}.alias";
export interface Interner<I extends Interner<I>> {
    readonly GenericArgs:unknown;
${[...ids].map(k=>'    readonly '+k+':{debug():string};').join("\n")}
    debug_assert_alias_term_args_compatible(kind:AliasTermKind<I>,args:I["GenericArgs"]):void;
}
export interface AliasTerm<I extends Interner<I>> {
    kind:AliasTermKind<I>;
    args:I["GenericArgs"];
    _use_alias_new_instead:undefined;
}
`);
  const rust=["use crate::{AliasTerm,Interner};",...d.row,...head,...row,"}"].join(" ");
  const ts=`import type { Interner, AliasTerm } from "${input}";

export type AliasTermKind<I extends Interner<I>> =
${terms};

export function debug<I extends Interner<I>>(self:AliasTermKind<I>) {
    return self.tag + " { def_id: " + self.def_id.debug() + " }";
}

const debug_assertions = ${debug};
`+print(a,`export function new_from_args<I extends Interner<I>>(
    @interner: I,
    kind: AliasTermKind<I>,
    args: I["GenericArgs"],
): AliasTerm<I> {
    if (debug_assertions) @interner.debug_assert_alias_term_args_compatible(kind, args);
    return { kind, args, _use_alias_new_instead: undefined }
}
`);
  const report=checkSimilarity(owner.id+"::new_from_args",rust,ts);
  return {rust,ts,report,spec:ctx.provide(owner,"alias",ts)};
}

export function inherentInputs(s:RecordScope,cx:RecordScope,evalCtx:RecordScope,term:RecordScope,con:RecordScope){
  definition(s,"NoSolutionOrRerunNonErased","enum","rustc_type_ir::solve");
  signature(cx,"fn inherent_alias_term_parent(self,def_id:Self::InherentAssocTermId)->Self::ImplId;");
  signature(evalCtx,"pub(super)fn fresh_args_for_item(&mut self,def_id:I::DefId)->I::GenericArgs");
  signature(term,"pub fn self_ty(self)->I::Ty");
  signature(term,"pub fn expect_inherent_def_id(self)->I::InherentAssocTermId");
  signature(term,"pub fn rebase_inherent_args_onto_impl(self,impl_args:I::GenericArgs,interner:I,)->I::GenericArgs");
  signature(term,"InherentTy{def_id:I::InherentAssocTyId}");
  signature(term,"InherentConstSelf{def_id:I::InherentAssocConstId}");
  signature(term,"InherentConstImpl{def_id:I::InherentAssocConstId}");
  signature(con,"InherentImpl{def_id:I::InherentAssocConstId}");
  // A freshly constructed InherentConstImpl is statically known in
  // the CTFE arm. Only inline its verified conversion to AliasConst.
  const ms=[];
  for(const {row} of term.source().implementations){
    const start=row.indexOf("{");
    if(!bind(row.slice(0,start),"impl<I:Interner>AliasTerm<I>"))continue;
    for(const m of members(row,start)){
      const c=bind(m.row,`pub fn expect_ct(self)->ty::AliasConst<I>{
        let kind=match self.kind @@arms;
        ty::AliasConst{kind,args:self.args,_use_alias_new_instead:()}
      }`);
      if(c)ms.push(c);
    }
  }
  need(ms.length===1,"alias const conversion");
  read(ms[0].arms,`{
    AliasTermKind::InherentConstSelf{def_id}=>{ty::AliasConstKind::InherentSelf{def_id}}
    AliasTermKind::InherentConstImpl{def_id}=>{ty::AliasConstKind::InherentImpl{def_id}}
    @@@rest
  }`);
}

// Resolve same-named derive macros, traits, aliases and variants through
// their respective namespaces. A borrowed interner still constructs the
// constant, but its static constructors are projected Rust methods.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {flagConstants} from "./folder-erasure";
import {folderMethods} from "./folder-methods";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {sequenceDerives} from "./record-sequences";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {unitEnum} from "./unit-enum";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);

export function constantCreation(ctx:RecordIndex,owner:RecordScope){
  const interner=definition(owner,"Interner","trait","rustc_type_ir::interner");
  signature(interner,"fn mk_ct_from_kind(self,kind:ConstKind<Self>)->Const<Self>;");
  const kind=definition(owner,"ConstKind","enum","rustc_type_ir::const_kind");
  signature(kind,"Error(I::ErrorGuaranteed),");
  signature(kind,"Alias(ty::IsRigid,ty::AliasConst<I>),");
  const blocks=owner.source().implementations.filter(d=>d.row.slice(0,d.row.indexOf("{")).join(" ")==="impl < I : Interner > Const < I >");
  need(blocks.length===1,"constant constructor block");
  const row=blocks[0].row,open=row.indexOf("{");
  const methods=[...members(row,open)].filter(m=>["new","new_error"].includes(m.row[m.start+1]));
  need(methods.length===2&&methods.every(m=>m.vis==="pub"&&m.attrs.every(attr=>attr.join("")==="inline")),"constant constructor signatures");
  const a:Capture={};
  requireShape(methods[0].row.slice(methods[0].start),"fn new(@cx:I,@kind:ConstKind<I>)->Self{@cx.mk_ct_from_kind(@kind)}",a);
  requireShape(methods[1].row.slice(methods[1].start),"fn new_error(@cx:I,@e:I::ErrorGuaranteed)->Self{Const::new(@cx,ConstKind::Error(@e))}",a);
  distinct([a.cx,a.kind,a.e,"Const","ConstKind"]);
  const rust=["use crate::{ConstKind,Interner};",...row.slice(0,open+1),...methods.flatMap(m=>m.row),"}"].join(" ");
  const input=ctx.provide(owner,"inputs",`${variantTags(kind,"ConstKind","ConstTag")}
export interface Interner {
    readonly Const:unknown;
    readonly ErrorGuaranteed:object;
    mk_ct_from_kind(kind:ConstKind<this>):this["Const"];
}
export type ConstKind<I extends Interner> = {tag:ConstTag.Error;e:I["ErrorGuaranteed"]};
export const ConstKind = {
    Error<E extends object>(e:E){return {tag:ConstTag.Error as const,e}}
};
`);
  const ts=substitute(`import { ConstKind, Interner } from "./${basename(owner.file,".rs")}.inputs";
export const Const = {
    new<I extends Interner>(@cx: I, @kind: ConstKind<I>): I["Const"] {
        return @cx.mk_ct_from_kind(@kind)
    },
    new_error<I extends Interner>(@cx: I, @e: I["ErrorGuaranteed"]) {
        return Const.new(@cx, ConstKind.Error(@e))
    }
}
`,a);
  const report=checkSimilarity(owner.id+"::Const",rust,ts);
  return {rust,ts,report,spec:ctx.provide(owner,"create",ts),input};
}

function inputs(ctx:RecordIndex,s:RecordScope,a:Capture){
  const ir=definition(s,"TypeFolder","trait","rustc_type_ir::fold");
  definition(s,"TypeFoldable","trait",ir.id);
  definition(s,"TypeSuperFoldable","trait",ir.id);
  const ext=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  signature(ext,"fn has_type_flags(&self,flags:TypeFlags)->bool;");
  definition(s,"ErrorGuaranteed","struct","rustc_span");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"TyCtxt","struct",ty.id+"::context");
  const aliases=definition(s,"Const","type",ty.id+"::consts");
  for(const n of ["ConstKind","Const","AliasConstKind"]){
    definition(s,"ty::"+n,"type",aliases.id);
    signature(aliases,"pub type "+n+"<'tcx>=ir::"+n+"<TyCtxt<'tcx>>;");
  }
  const ct=definition(aliases,"ir::Const","struct","rustc_type_ir::sty::consts");
  signature(ct,"pub fn kind(self)->ConstKind<I>");
  const variants=definition(aliases,"ir::AliasConstKind","enum","rustc_type_ir::const_kind");
  signature(variants,`pub enum AliasConstKind<I:Interner>{
    Projection{def_id:I::TraitAssocConstId},InherentSelf{def_id:I::InherentAssocConstId},
    InherentImpl{def_id:I::InherentAssocConstId},Free{def_id:I::FreeConstAliasId},Anon{def_id:I::AnonConstId},}`);
  const alias=definition(aliases,"ir::AliasConst","type","rustc_type_ir::ty::alias");
  signature(alias,"pub type AliasConst<I>=Alias<I,AliasConstKind<I>>;");
  signature(alias,"pub kind:K,pub args:I::GenericArgs,");
  signature(definition(s,"EarlyBinder","type",ty.id+"::sty"),"pub type EarlyBinder<'tcx,T>=ir::EarlyBinder<TyCtxt<'tcx>,T>;");
  signature(definition(aliases,"ir::EarlyBinder","struct","rustc_type_ir::binder"),"pub fn instantiate<A>(self,cx:I,args:A)->Unnormalized<I,T>");
  signature(ir.parent?.()?.child("unnormalized"),"pub fn skip_norm_wip(self)->T{self.value}");
  signature(ty.child("erase_regions"),"pub fn erase_and_anonymize_regions<T>(self,value:T)->T");
  signature(ty.parent?.()?.child("queries"),"query thir_abstract_const(key:DefId)->Result<Option<ty::EarlyBinder<'tcx,ty::Const<'tcx>>>,ErrorGuaranteed>");
  const f=s.find(["ty","TypeFlags"]);
  need(f?.owner.id==="rustc_type_ir::flags","constant flags");
  const flags=flagConstants({...ctx,scope:ty},"TypeFlags",[a.bit]);
  const base=folderMethods(ctx,ir),make=constantCreation(ctx,ct);
  const types=ctx.provide(s,"ty",`import type { TypeSuperFoldable,TypeFoldable } from ${quote(base.spec)};
import type { Interner } from ${quote(base.inputs)};
import type { Result,Option } from "@rc2ts/compat";
import { ConstTag, type ConstKind as Creation } from ${quote(make.input)};
import { Const as Factory } from ${quote(make.spec)};
export { TypeFlags } from ${quote(flags.spec)};
export { ConstTag as ConstKind };
${variantTags(variants,"AliasConstKind")}
export type ErrorGuaranteed = object;
export interface Ty<I> extends TypeSuperFoldable<TyCtxt<I>,Ty<I>> {}
export interface Clauses<I> extends TypeSuperFoldable<TyCtxt<I>,Clauses<I>> {}
export interface Args<I> extends TypeFoldable<TyCtxt<I>,Args<I>> {}
export interface AliasConst<I> {
    kind:{tag:AliasConstKind;def_id:object};
    args:Args<I>;
}
export interface Const<I> extends TypeSuperFoldable<TyCtxt<I>,Const<I>> {
    kind():{tag:ConstTag.Alias;alias_const:AliasConst<I>}|{tag:Exclude<ConstTag,ConstTag.Alias>};
}
export const Const=Factory;
export interface EarlyBinder<I,T> {
    instantiate(cx:TyCtxt<I>,args:Args<I>):{skip_norm_wip():T};
}
export interface TyCtxt<I> extends Interner<TyCtxt<I>> {
    readonly Ty:Ty<I>;
    readonly Const:Const<I>;
    readonly Clauses:Clauses<I>;
    readonly Region:unknown;
    readonly ErrorGuaranteed:ErrorGuaranteed;
    mk_ct_from_kind(kind:Creation<this>):Const<I>;
    thir_abstract_const(def_id:object):Result<Option<EarlyBinder<I,Const<I>>>,ErrorGuaranteed>;
    erase_and_anonymize_regions(value:Args<I>):Args<I>;
}
`);
  return `export * as ty from ${quote(types)};
export { type ErrorGuaranteed,Const,type EarlyBinder,type Ty,type TyCtxt } from ${quote(types)};
export { TypeFolder,type TypeFoldable,type TypeSuperFoldable } from ${quote(base.spec)};
export type { TypeVisitable as TypeVisitableExt } from ${quote(base.inputs)};
export type { Result,Option } from "@rc2ts/compat";
`;
}

export function constantFolders(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["thir_abstract_const","AliasConstKind","TypeFolder","TypeFoldable","skip_norm_wip"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","impl","type"]);
  need(plan?.items.map(e=>e.kind).join()==="enum,enum,impl,type,impl","constant fold declarations");
  const ctx=resolve.recordIndex(),s=ctx.scope,{items,notes}=plan;
  const names:Row=[],macros:Row=[],paths=new Set<string>();
  const deriveNames=new Set(["StableHash","TyDecodable","TyEncodable","TypeVisitable"]);
  for(const u of plan.groups.flat()){
    const b=s.find([u.local]);
    need(!u.glob&&u.path.at(-1)===u.local&&b&&sameBinding(s.find(u.path),b),"constant import "+u.local);
    if(!deriveNames.has(u.local)){names.push(u.local);continue;}
    const derive=resolve.deriveType?.(u);
    need(derive&&derive.name===u.local&&!derive.attribute&&resolve.isDerive?.(u.local,[]),"compiler derive "+u.local);
    paths.add(derive.spec);macros.push(u.local);
  }
  const expected=["ty","Const","EarlyBinder","Ty","TyCtxt","TypeFoldable","TypeFolder","TypeSuperFoldable","TypeVisitableExt"];
  need(paths.size===1&&names.shift()==="ErrorGuaranteed"&&[...names].sort().join()===expected.sort().join(),"macro and type imports");
  const [unit,status,convert,alias,impl]=items,a:Capture={};
  const used=new Set<string>();
  for(const d of [unit.d,status.d]){
    need(d.vis==="pub","public enum");
    sequenceDerives(s,d.attrs,used);
  }
  need(used.delete("TypeFoldable")&&[...used].sort().join()===[...macros].sort().join(),"derive registrations");
  const cast=unit.d.row.slice(unit.d.start);
  requireShape(cast,"enum @cast{@as,@use,}",a);
  requireShape(status.d.row.slice(status.d.start),"enum @status{Error(ErrorGuaranteed),@infer,@param,}",a);
  need(s.prelude("From")&&s.prelude("Result")&&s.prelude("Option"),"standard traits");
  requireShape(convert.d.row,"impl From<ErrorGuaranteed> for @status{fn from(@e:ErrorGuaranteed)->@status{@status::Error(@e)}}",a);
  requireShape(alias.d.row,"pub type @abstract<'@lt>=Result<Option<EarlyBinder<'@lt,ty::Const<'@lt>>>,ErrorGuaranteed>;",a);
  requireShape(impl.d.row,`impl<'@lt> TyCtxt<'@lt>{
    pub fn @expand<@T:TypeFoldable<TyCtxt<'@lt>>>(self,@ac:@T)->@T {
      struct @folder<'@lt>{@tcx:TyCtxt<'@lt>,}
      impl<'@lt> TypeFolder<TyCtxt<'@lt>> for @folder<'@lt>{
        fn cx(&self)->TyCtxt<'@lt>{self.@tcx}
        fn fold_ty(&mut self,@ty:Ty<'@lt>)->Ty<'@lt>{
          if @ty.has_type_flags(ty::TypeFlags::@bit){@ty.super_fold_with(self)}else{@ty}
        }
        fn fold_const(&mut self,@c:Const<'@lt>)->Const<'@lt>{
          let @ct=match @c.kind(){
            ty::ConstKind::Alias(_,@alias)=>{
              let def_id=match @alias.kind{
                ty::AliasConstKind::Projection{def_id}|ty::AliasConstKind::InherentSelf{def_id}
                |ty::AliasConstKind::InherentImpl{def_id}|ty::AliasConstKind::Free{def_id}
                |ty::AliasConstKind::Anon{def_id}=>def_id,};
              match self.@tcx.thir_abstract_const(def_id){
                Err(@e)=>ty::Const::new_error(self.@tcx,@e),
                Ok(Some(@bac))=>{
                  let @args=self.@tcx.erase_and_anonymize_regions(@alias.args);
                  let @bac=@bac.instantiate(self.@tcx,@args).skip_norm_wip();
                  return @bac.fold_with(self);
                }
                Ok(None)=>@c,
              }
            }
            _=>@c,};
          @ct.super_fold_with(self)
        }
      }
      @ac.fold_with(&mut @folder{@tcx:self})
    }
  }`,a);
  distinct([...names,...macros,"ErrorGuaranteed","Option","Result",a.cast,a.status,a.abstract,a.expand,a.folder,a.ac,a.T]);
  distinct([a.c,a.ct,a.alias,a.bac,a.args,"ty","def_id","k","r"]);
  need(a.tcx!=="constructor"&&a.tcx!=="cx"&&a.infer!==a.param&&!["Error"].includes(a.infer)&&a.param!=="Error","folder bindings");
  ctx.provide(s,"inputs",inputs(ctx,s,a));
  const spec=quote(ctx.relative(s,"inputs"));
  const lines=[...notes(1),"import { ErrorGuaranteed } from "+spec+";",
    "import type { "+macros.join(", ")+" } from "+quote([...paths][0])+";",
    "import { "+names.join(", ")+", Result, Option } from "+spec+";","",...notes(unit.at+1)];
  const base=unit.at+unit.d.start;
  lines.push(unitEnum(typeName(a.cast),[a.as,a.use].map((n,i)=>({name:typeName(n),docs:notes(base+4+2*i)}))));
  // The only payload is an object. The two unit tags are strings, so the
  // identity conversion preserves the exact error token without ambiguity.
  lines.push(...notes(status.at+1),substitute(`export type @status = ErrorGuaranteed | "@infer" | "@param";`,a),
    ...notes(convert.at+1),substitute(`export namespace @status {
    export function from(@e: ErrorGuaranteed): @status {
        return @e
    }
}`,a),"",...notes(alias.at+1),substitute(`export type @abstract<$@lt> =
    Result<Option<EarlyBinder<$@lt, ty.Const<$@lt>>>, ErrorGuaranteed>;`,a),"",...notes(impl.at+1),
    substitute(`export function @expand<$@lt, @T extends TypeFoldable<TyCtxt<$@lt>,@T>>(self: TyCtxt<$@lt>, @ac: @T): @T {
    class @folder<$@lt> extends TypeFolder<TyCtxt<$@lt>> {
        constructor(readonly @tcx: TyCtxt<$@lt>) { super(); }
        cx(this: this): TyCtxt<$@lt> {
            return this.@tcx
        }
        fold_ty(this: this, $@ty: Ty<$@lt>): Ty<$@lt> {
            if ($@ty.has_type_flags(ty.TypeFlags.@bit)) {
                return $@ty.super_fold_with(this)
            } else {
                return $@ty
            }
        }
        fold_const(this: this, @c: Const<$@lt>): Const<$@lt> {
            let @ct = @c, k = @c.kind();
            if (k.tag === ty.ConstKind.Alias) {
                let { alias_const${a.alias==="alias_const"?"":": @alias"} } = k;
                let def_id;
                switch (@alias.kind.tag) {
                    case ty.AliasConstKind.Projection:
                    case ty.AliasConstKind.InherentSelf:
                    case ty.AliasConstKind.InherentImpl:
                    case ty.AliasConstKind.Free:
                    case ty.AliasConstKind.Anon: ({ def_id } = @alias.kind);
                }
                let r = this.@tcx.thir_abstract_const(def_id);
                if (!r.ok) @ct = ty.Const.new_error(this.@tcx, r.error);
                else if (r.value !== null) {
                    let @args = this.@tcx.erase_and_anonymize_regions(@alias.args);
                    let @bac = r.value.instantiate(this.@tcx, @args).skip_norm_wip();
                    return @bac.fold_with(this);
                }
            }
            return @ct.super_fold_with(this)
        }
    }
    return @ac.fold_with(new @folder(self))
}`,a),...notes(Infinity),"");
  return lines.join("\n");
}

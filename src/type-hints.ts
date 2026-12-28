// Fold a Copy enum of type hints. The branch adjustment, rvalue-tail
// query and conversion to an optional hard constraint use different
// resolution methods. Keep the actual FnCtxt as a borrowed receiver.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {arms} from "./query-patterns";
import {signature} from "./lint-handler";
import {obligationCause} from "./obligation-cause";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

function operands(s:RecordScope){
  const f=definition(s,"FnCtxt","struct","rustc_hir_typeck::fn_ctxt");
  const root=definition(f,"TypeckRootCtxt","struct","rustc_hir_typeck::typeck_root_ctxt");
  const infer=definition(root,"InferCtxt","struct","rustc_infer::infer");
  signature(f,"pub(super) body_def_id:LocalDefId,");
  signature(f,`impl<'a,'tcx>Deref for FnCtxt<'a,'tcx>{
    type Target=TypeckRootCtxt<'tcx>;fn deref(&self)->&Self::Target{self.root_ctxt}}`);
  signature(f.child("_impl"),`pub(crate)fn deeply_resolve_ignoring_regions_with_obligations<T:TypeFoldable<TyCtxt<'tcx>>,>(
    &self,mut t:T,)->T{`);
  signature(root,`impl<'tcx>Deref for TypeckRootCtxt<'tcx>{
    type Target=InferCtxt<'tcx>;fn deref(&self)->&Self::Target{&self.infcx}}`);
  signature(infer,"pub fn deeply_resolve_ignoring_regions<T>(&self,value:T)->T");
  signature(infer,"pub fn next_ty_var(&self,span:Span)->Ty<'tcx>{");
  signature(infer,"pub tcx:TyCtxt<'tcx>,");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const sty=definition(s,"ty::TyKind","type",ty.id+"::sty");
  const adt=definition(s,"ty::AdtDef","struct",ty.id+"::adt");
  const ir=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  signature(adt,"pub fn did(self)->DefId{self.0.0.did}");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>{**self.0.0}");
  signature(sty,"pub fn is_ty_var(self)->bool{matches!(self.kind(),Infer(TyVar(_)))}");
  signature(ty.parent?.()?.child("queries"),"query def_span(def_id:DefId)->Span{");
  signature(ty.child("util"),`pub fn struct_tail_raw(self,mut ty:Ty<'tcx>,cause:&ObligationCause<'tcx>,
    mut normalize:impl FnMut(Unnormalized<'tcx,Ty<'tcx>>)->Ty<'tcx>,mut f:impl FnMut()->(),)->Ty<'tcx>{`);
  signature(sty,"pub type Unnormalized<'tcx,T>=ir::Unnormalized<TyCtxt<'tcx>,T>;");
  signature(definition(sty,"ir::Unnormalized","struct","rustc_type_ir::unnormalized"),"pub fn skip_normalization(self)->T{self.value}");
  definition(s,"Span","struct","rustc_span::span_encoding");
  for(const name of ["Adt","Slice","Str","Dynamic"]){
    const v=s.variant(["ty",name]);
    need(v&&v.owner===ir&&v.variant===name&&v.name==="TyKind","type kind binding "+name);
  }
  signature(ir,"Adt(I::AdtDef,I::GenericArgs),");
  signature(ir,"Slice(I::Ty),");
  signature(ir,"Dynamic(I::BoundExistentialPredicates,Region<I>),");
  signature(ir,"Str,");
  const row=ir.source().items.get("TyKind")!.row;
  return parts(row.slice(row.indexOf("{")+1,-1)).map(p=>typeName(p[0])).filter(t=>t!=="Adt");
}

function inputs(a:Capture,tags:Row,spec:string,payloads:Row){
  return `import type { ObligationCause } from "${spec}";
export { Option, Some, None } from "@rc2ts/compat";
export type Span = bigint;
export type Enum<X> = { [K in keyof X]: { kind: K, data: X[K] } }[keyof X];
export type LocalDefId = ObligationCause<unknown>["body_def_id"];
export type DefId = { readonly krate: number, readonly index: number };
export type Kind = { tag: "Adt", adt_def: { did(): DefId } } | { tag: ${tags.map(t=>JSON.stringify(t)).join(" | ")} };
export interface Ty<I> {
    kind(): Kind;
    is_ty_var(): boolean;
}
export interface Raw<I> { skip_normalization(): Ty<I> }
export interface FnCtxt<A, I> {
    readonly body_def_id: LocalDefId;
    readonly tcx: {
        def_span(id: LocalDefId | DefId): Span;
        struct_tail_raw(t: Ty<I>, cause: ObligationCause<I>, normalize: (raw: Raw<I>) => Ty<I>, step: () => void): Ty<I>;
    };
    deeply_resolve_ignoring_regions_with_obligations(t: Ty<I>): Ty<I>;
    deeply_resolve_ignoring_regions(t: Ty<I>): Ty<I>;
    next_ty_var(span: Span): Ty<I>;
}
export const ${a.enum} = {
    ${a.empty}: { kind: "${a.empty}", data: null } as const,
${payloads.map(k=>'    '+k+'<I>(data: Ty<I>) { return { kind: "'+k+'" as const, data } },').join("\n")}
};
`;
}

// A resolution method rebuilds each variant in its original position.
// Prove the mapping is total. A grouped optional projection must also
// bind the same variable on every alternative.
function resolutions(row:Row,payloads:Row,a:Capture){
  const open=row.indexOf("{");
  requireShape(row.slice(0,open+4),"fn @resolve(self,@fcx:&FnCtxt<'@life,'@lt>)->@enum<'@lt>{match self{",a);
  need(row.at(-1)==="}"&&row.at(-2)==="}","resolution body");
  const pending=new Set([a.empty,...payloads]),lines:Row=[];
  for(const arm of arms(row.slice(open+4,-2))){
    const [pattern]=arm.patterns,key=pattern[0];
    need(arm.patterns.length===1&&pending.delete(key),"unique resolution arm");
    if(key===a.empty){
      requireShape(pattern,"@empty",a);requireShape(arm.body,"@empty",a);
      lines.push('        case "'+key+'": return '+key);
    }else{
      const bind:Capture={key,fcx:a.fcx};
      requireShape(pattern,"@key(@item)",bind);
      need(bind.item!==a.fcx,"shadowed type context");
      requireShape(arm.body,"@key(@fcx.deeply_resolve_ignoring_regions(@item))",bind);
      lines.push('        case "'+key+'": return '+key+'('+a.fcx+'.deeply_resolve_ignoring_regions(self.data))');
    }
  }
  need(!pending.size,"exhaustive resolution");
  return lines.join("\n");
}

function optional(row:Row,payloads:Row,a:Capture,only:boolean){
  const open=row.indexOf("{");
  requireShape(row.slice(0,open),"pub(super)fn "+(only?"@only":"@option")+"(self,@fcx:&FnCtxt<'@life,'@lt>)->Option<Ty<'@lt>>",a);
  const n=only?4:9;
  requireShape(row.slice(open,open+n),only?"{match self{":"{match self.@resolve(@fcx){",a);
  need(row.at(-1)==="}"&&row.at(-2)==="}","optional body");
  const pending=new Set([a.empty,...payloads]),lines:Row=[];
  for(const arm of arms(row.slice(open+n,-2))){
    const empty=arm.body.length===1&&arm.body[0]==="None";
    if(!empty)requireShape(arm.body,only?"Some(@fcx.deeply_resolve_ignoring_regions(@ty))":"Some(@ty)",a);
    const cases=arm.patterns.map(p=>{
      const key=p[0];
      need(pending.delete(key)&&(empty===(only?key!==a.hard:key===a.empty)),"optional variant");
      requireShape(p,key+(key===a.empty?"":empty?"(_)":"(@ty)"),a);
      return 'case "'+key+'":';
    });
    lines.push("        "+cases.join(" ")+" return "+(empty?"None":only?"Some("+a.fcx+".deeply_resolve_ignoring_regions(self.data))":"Some(e.data)"));
  }
  need(!pending.size,"exhaustive optional projection");
  return lines.join("\n");
}

export function typeHints(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["deeply_resolve_ignoring_regions_with_obligations","struct_tail_raw","enum","FnCtxt","ObligationCause"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","impl"]);
  need(plan?.items.map(i=>i.kind).join()==="enum,impl","type hint implementations");
  const {items:[head,impl],groups,notes}=plan,a:Capture={};
  const ctx=resolve.recordIndex(),s=ctx.scope,module=basename(s.file,".rs");
  const start=head.d.row.indexOf("{");
  requireShape(head.d.row.slice(0,start+1),"#[derive(Copy,Clone,Debug)]pub(crate)enum @enum<'@lt>{",a);
  const [unit,...tuples]=parts(head.d.row.slice(start+1,-1));
  requireShape(unit,"@empty",a);
  const payloads=tuples.map(t=>{
    const b:Capture={lt:a.lt};requireShape(t,"@kind(Ty<'@lt>)",b);return b.kind;
  });
  const imports=groups.flat();
  need(imports.map(u=>u.path.join("::")).join()==="rustc_middle::traits::ObligationCause,rustc_middle::ty,rustc_middle::ty::Ty,rustc_span::Span,super::"+a.enum+",super::FnCtxt"&&
    imports[4].glob&&imports.every((u,i)=>i===4||!u.glob&&u.local===u.path.at(-1))&&
    ["None","Some","Option","Copy","Clone","Debug"].every(t=>s.prelude(t)),"type hint imports");
  const variants=[a.empty,...payloads];
  for(const t of variants){
    const v=s.variant([t]);
    need(v?.owner===s&&v.name===a.enum&&v.variant===t,"enum glob "+t);
  }
  const row=impl.d.row,open=row.indexOf("{");
  requireShape(row.slice(0,open),"impl<'@life,'@lt>@enum<'@lt>",a);
  const fn=[...members(row,open)];
  need(fn.length===6,"complete type hint methods");
  requireShape(fn[0].row,`pub(super)fn @adjust(&self,@fcx:&FnCtxt<'@life,'@lt>,)->@enum<'@lt>{
    match *self{
      @hard(@ety)=>{let @ety=@fcx.deeply_resolve_ignoring_regions_with_obligations(@ety);
        if !@ety.is_ty_var(){@hard(@ety)}else{@empty}}
      @wide(@ety)=>@wide(@ety),_=>@empty,}}`,a);
  requireShape(fn[1].row,`pub(super)fn @hint(@fcx:&FnCtxt<'@life,'@lt>,@ty:Ty<'@lt>)->@enum<'@lt>{
    let @span=match @ty.kind(){
      ty::Adt(@adt,_)=>@fcx.tcx.def_span(@adt.did()),
      _=>@fcx.tcx.def_span(@fcx.body_def_id),};
    let @cause=ObligationCause::misc(@span,@fcx.body_def_id);
    match @fcx.tcx.struct_tail_raw(@ty,&@cause,|@ty|@ty.skip_normalization(),||{}).kind(){
      ty::Slice(_)|ty::Str|ty::Dynamic(..)=>@wide(@ty),_=>@hard(@ty),}}`,a);
  need(payloads.includes(a.hard)&&payloads.includes(a.wide)&&a.hard!==a.wide,"distinct typed hints");
  const resolved=resolutions(fn[2].row,payloads,a),options=optional(fn[3].row,payloads,a,false),hard=optional(fn[4].row,payloads,a,true);
  requireShape(fn[5].row,`pub(super)fn @target(self,@fcx:&FnCtxt<'@life,'@lt>,@span:Span)->Ty<'@lt>{
    self.@only(@fcx).unwrap_or_else(||@fcx.next_ty_var(@span))}`,a);
  distinct([module]);distinct([a.life,a.lt]);
  distinct([...variants,a.enum,a.adjust,a.hint,a.resolve,a.option,a.only,a.target,a.fcx,a.ty,a.span,a.cause,a.ety,
    "E","Ty","Span","Enum","ObligationCause","FnCtxt","Option","Some","None","self","e","kind"]);
  const tags=operands(s),cause=definition(s,"ObligationCause","struct","rustc_middle::traits");
  const {spec}=obligationCause(ctx,cause);
  ctx.provide(s,"types",inputs(a,tags,spec,payloads));
  const lines=['import { ObligationCause } from "'+spec+'";',
    'import { Ty, Span, '+a.enum+' as E, FnCtxt, Option, Some, None, Enum } from "./'+module+'.types";',"",
    "const { "+variants.join(", ")+" } = E;","export const "+a.enum+" = E;",
    ...notes(head.at+1),substitute("export type @enum<$@lt> = Enum<{",a)];
  for(const id of variants)lines.push(...notes(head.at+head.d.row.indexOf(id)+1),"    "+id+": "+(id===a.empty?"null":"Ty<$"+a.lt+">")+",");
  lines.push("}>;","");
  let at=impl.at+open+1;
  function emit(i:number,template:string){
    const comment=notes(at+1);
    at+=fn[i].row.length;
    const inner=notes(at);
    lines.push(...comment,...(i===1?[]:inner),substitute(template,a).replace("%TAIL%",inner.map(t=>"    "+t+"\n").join("")),"");
  }
  emit(0,`export function @adjust<$@life, $@lt>(self: @enum<$@lt>, @fcx: FnCtxt<$@life, $@lt>): @enum<$@lt> {
    switch (self.kind) {
        case "@hard": {
            let @ety = @fcx.deeply_resolve_ignoring_regions_with_obligations(self.data);
            return !@ety.is_ty_var() ? @hard(@ety) : @empty
        }
        case "@wide": return @wide(self.data)
        default: return @empty
    }
}`);
  emit(1,`export function @hint<$@life, $@lt>(@fcx: FnCtxt<$@life, $@lt>, @ty: Ty<$@lt>): @enum<$@lt> {
    let kind = @ty.kind();
    let @span = kind.tag === "Adt" ? @fcx.tcx.def_span(kind.adt_def.did()) : @fcx.tcx.def_span(@fcx.body_def_id);
    let @cause = ObligationCause.misc(@span, @fcx.body_def_id);
%TAIL%    switch (@fcx.tcx.struct_tail_raw(@ty, @cause, @ty => @ty.skip_normalization(), () => {}).kind().tag) {
        case "Slice": case "Str": case "Dynamic": return @wide(@ty)
        default: return @hard(@ty)
    }
}`);
  emit(2,`function @resolve<$@life, $@lt>(self: @enum<$@lt>, @fcx: FnCtxt<$@life, $@lt>): @enum<$@lt> {
    switch (self.kind) {
${resolved}
    }
}`);
  emit(3,`export function @option<$@life, $@lt>(self: @enum<$@lt>, @fcx: FnCtxt<$@life, $@lt>): Option<Ty<$@lt>> {
    const e = @resolve(self, @fcx);
    switch (e.kind) {
${options}
    }
}`);
  emit(4,`export function @only<$@life, $@lt>(self: @enum<$@lt>, @fcx: FnCtxt<$@life, $@lt>): Option<Ty<$@lt>> {
    switch (self.kind) {
${hard}
    }
}`);
  emit(5,`export function @target<$@life, $@lt>(self: @enum<$@lt>, @fcx: FnCtxt<$@life, $@lt>, @span: Span): Ty<$@lt> {
    return @only(self, @fcx) ?? @fcx.next_ty_var(@span)
}`);
  return [...lines,...notes(Infinity)].join("\n");
}

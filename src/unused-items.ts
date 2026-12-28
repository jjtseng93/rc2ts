// Two-stage diagnostics: aggregate Copy IDs in an unordered set, then
// check candidates in the resolver's order. Snippet extraction remains
// inside the diagnostic so suppressed lints never need a source lookup.
import {implementationItems} from "./associated-impl-syntax";
import {bind,print,type Captures} from "./choice-head";
import {diagnosticState} from "./diagnostic-state";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {signature,variantTags} from "./lint-handler";
import {same} from "./query-contract";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {Use} from "./use";

function unordered(scope:RecordScope){
  const set=binding(scope,"UnordSet","struct"),s=set.owner;
  need(binding(scope,"ExtendUnord","trait").owner===s&&s.id==="rustc_data_structures::unord","unordered API");
  const hash=s.find(["FxHashSet"]);
  need(hash?.hashSet||hash?.external==="rustc_hash::FxHashSet","unordered hash storage");
  signature(s,"pub struct UnordSet<V:Eq+Hash>{inner:FxHashSet<V>,}");
  signature(s,"impl<V:Eq+Hash>UnordCollection for UnordSet<V>{}");
  signature(s,`const impl<V:Eq+Hash>Default for UnordSet<V>{
    #[inline] fn default()->Self{Self{inner:FxHashSet::with_hasher(FxBuildHasher)}}
  }`);
  signature(s,"pub fn insert(&mut self,v:V)->bool{self.inner.insert(v)}");
  signature(s,"pub fn contains<Q:?Sized>(&self,v:&Q)->bool where V:Borrow<Q>,Q:Hash+Eq,{self.inner.contains(v)}");
  signature(s,"pub fn items(&self)->UnordItems<&V,impl Iterator<Item=&V>>{UnordItems(self.inner.iter())}");
  signature(s,"pub struct UnordItems<T,I:Iterator<Item=T>>(I);");
  signature(s,`impl<'a,T:Copy+'a,I:Iterator<Item=&'a T>>UnordItems<&'a T,I>{
    #[inline] pub fn copied(self)->UnordItems<T,impl Iterator<Item=T>>{UnordItems(self.0.copied())}
  }`);
  signature(s,`impl<C:Extend<T>+UnordCollection,T>ExtendUnord<T>for C{
    #[inline] fn extend_unord<I:Iterator<Item=T>>(&mut self,items:UnordItems<T,I>){self.extend(items.0)}
  }`);
  signature(s,`impl<V:Hash+Eq>Extend<V>for UnordSet<V>{
    #[inline] fn extend<T:IntoIterator<Item=V>>(&mut self,iter:T){self.inner.extend(iter)}
  }`);
}

function inputs(ctx:RecordIndex,a:Captures,uses:Use[]){
  const {scope}=ctx,code=(s:string)=>print(a,s),q=(s:string)=>JSON.stringify(s);
  const names=new Set(["ExtendUnord","UnordSet","Diag","DiagCtxtHandle","Diagnostic","Level","DefKind",
    "LocalDefId",a.lint[0],"TyCtxt","Span","debug"]);
  for(const u of uses){
    need(!u.glob&&u.local===u.path.at(-1)&&names.delete(u.local),"unexpected diagnostic import "+u.local);
    if(u.local==="debug")need(scope.macro(u.path)?.owner===scope.macro(["debug"])?.owner,"debug origin");
    else same(scope,u.path.join("::"),binding(scope,u.local));
  }
  need(!names.size&&["format","Ok","debug_assert_eq"].every(k=>scope.prelude(k)),"diagnostic imports");
  unordered(scope);
  const key=binding(scope,"LocalDefId","struct"),kind=binding(scope,"DefKind","enum");
  const ty=binding(scope,"TyCtxt","struct").owner,span=binding(scope,"Span","struct");
  const map=scope.find(["rustc_middle","hir","map"])?.owner.child("map");
  const queries=scope.find(["rustc_middle","queries"])?.owner.child("queries");
  need(queries&&map&&ty.id==="rustc_middle::ty::context"&&key.owner.id==="rustc_span::def_id","query inputs");
  same(queries,"LocalDefId",key);same(queries,"DefKind",kind);same(queries,"Span",span);
  same(queries,"UnordSet",binding(scope,"UnordSet"));
  signature(key.owner,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  signature(map,code("pub fn @owners(self)->impl Iterator<Item=LocalDefId>{"));
  signature(map,code("pub fn @hir(self,def_id:impl IntoQueryKey<LocalDefId>)->HirId{"));
  signature(queries,code("query @imports(key:LocalDefId)->&'tcx UnordSet<LocalDefId>{"));
  signature(queries,code("query @resolve(_:())->&'tcx ResolverGlobalCtxt{"));
  signature(queries,code("query @kind(def_id:DefId)->DefKind{"));
  signature(queries,code("query @visibility(def_id:DefId)->ty::Visibility<ModId>{"));
  signature(queries,code("query @spanOf(def_id:DefId)->Span{"));
  signature(binding(queries,"ResolverGlobalCtxt","struct").owner,code("pub @candidates:FxIndexSet<LocalDefId>,"));
  signature(ty.parent?.(),code("pub fn @public(self)->bool{matches!(self,Visibility::Public)}"));
  signature(ty,code("pub @session:&'tcx Session,"));
  const session=binding(ty,"Session","struct").owner;
  signature(session,code("pub fn @source(&self)->&SourceMap{"));
  signature(binding(session,"SourceMap","struct").owner,code("pub fn @lookup(&self,sp:Span)->Result<String,SpanSnippetError>{"));
  signature(span.owner,code("pub fn @dummy(self)->bool{"));
  signature(ty,code("pub fn @emit(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a> Diagnostic<'a>,)"));
  const diag=binding(scope,"Diag","struct").owner;
  need(binding(scope,"Diagnostic","trait").owner===diag,"diagnostic trait");
  signature(diag,"pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}");
  const lint=binding(scope,a.lint[0],"static");
  need(lint.owner.id==="rustc_lint_defs::builtin"&&ctx.recordExport?.(lint.owner,lint.name,"export const "+lint.name+" = new Lint("),"lint export");
  const {provider,origin}=diagnosticState(ctx),path=ctx.link(lint.owner);
  const kinds=variantTags(kind.owner,kind.name);
  need(kinds.includes("    "+a.expected[0]+","),"definition tag");
  const support=(parts:TemplateStringsArray,...values:string[])=>parts.map((s,i)=>code(s)+(values[i]??"")).join("");
  ctx.provide(scope,"imports",`import type { Result } from "@rc2ts/compat";
import type { Location as Loc } from "@rc2ts/host";
import { UnordSet } from "@rc2ts/collections";
export { debug_assert_eq } from "@rc2ts/compat";
export { debug } from "@rc2ts/linked";
export type { ExtendUnord } from "@rc2ts/collections";
`+support`import { Diag } from ${q(provider)};
import type { DiagCtxtHandle, Level } from ${q(origin)};
import type { Span as SourceSpan } from ${q(ctx.typeImport(scope,["rustc_span","Span"],true))};
import { @lint } from ${q(path)};
export { Diag, type DiagCtxtHandle, type Level, type Loc, @lint, UnordSet };
export type Span = SourceSpan & { @dummy(): boolean };
export interface Diagnostic {
    into_diag<a>(dcx: DiagCtxtHandle<a>, level: Level, at: Loc): Diag<a>;
}
export type LocalDefId = { readonly local_def_index: number };
export interface HirId { readonly owner: { readonly def_id: LocalDefId }; readonly local_id: { index(): number } }
export interface TyCtxt<@life> {
    @session: { @source(): { @lookup(span: Span): Result<string,unknown> } };
    @owners(): Iterable<LocalDefId>;
    @imports(id: LocalDefId): UnordSet<LocalDefId>;
    @resolve(unit: void): { @candidates: { iter(): Iterable<LocalDefId> } };
    @kind(id: LocalDefId): DefKind;
    @visibility(id: LocalDefId): { @public(): boolean };
    @spanOf(id: LocalDefId): Span;
    @hir(id: LocalDefId): HirId;
    @emit(lint: typeof @lint, id: HirId, span: Span, diagnostic: Diagnostic): void;
}
`+kinds.trimEnd()+"\n");
}

export function unusedItems(tokens:Row,get:(()=>RecordIndex)|undefined,debugAssertions=true){
  if(!get||!["UnordSet","ExtendUnord","Diagnostic","debug_assert_eq","format","extend_unord"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  if(!plan||plan.items.length!==3)return;
  const a=bind(plan.items.flatMap(x=>x.d.row),`
    struct @message<'@life>{ @tcx:TyCtxt<'@life>,@span:Span, }
    impl<'@l,'@life>Diagnostic<'@l> for @message<'@life>{
      fn into_diag(self,@dcx:DiagCtxtHandle<'@l>,@level:Level)->Diag<'@l>{
        let Self{@tcx,@span}=self;
        if let Ok(@snippet)=@tcx.@session.@source().@lookup(@span){
          Diag::new(@dcx,@level,format!(@@withSnippet))
        }else{Diag::new(@dcx,@level,@@plain)}
      }
    }
    pub(super) fn @check(@tcx:TyCtxt<'_>,():()){
      let mut @used=UnordSet::<LocalDefId>::default();
      for @item in @tcx.@owners(){
        let @list=@tcx.@imports(@item);
        debug!(@@event,@item,@list);
        @used.extend_unord(@list.items().copied());
      }
      for &@id in @tcx.@resolve(()).@candidates.iter(){
        debug_assert_eq!(@tcx.@kind(@id),DefKind::@expected);
        if @tcx.@visibility(@id).@public(){continue;}
        if @used.contains(&@id){continue;}
        let @span=@tcx.@spanOf(@id);
        if @span.@dummy(){continue;}
        @tcx.@emit(@lint,@tcx.@hir(@id),@span,@message{@tcx,@span},);
      }
    }`);
  if(!a)return;
  const ctx=get(),{scope}=ctx,q=(v:string)=>JSON.stringify(v);
  inputs(ctx,a,plan.groups.flat());
  const event=stringToken(a.event[0]),plain=stringToken(a.plain[0]);
  need(event&&event.match(/\{[^{}]*\}/g)?.join("")==="{:?}{:#?}"&&
    !/[{}]/.test(event.replace("{:?}","").replace("{:#?}","")),"debug event");
  verifyEvent(scope,"debug",[...a.event,",",...a.item,",",...a.list]);
  const parts=stringToken(a.withSnippet[0])?.split("{"+a.snippet[0]+"}");
  need(parts?.length===2&&!/[{}]/.test(parts.join(""))&&plain!==undefined,"diagnostic snippet");
  const [before,after]=parts;
  const format=[before&&q(before),typeName(a.snippet[0])+".value",after&&q(after)].filter(Boolean).join(" + ");
  const notes=plan.notes(Infinity);
  const assertion=debugAssertions?print(a,"        debug_assert_eq(@tcx.@kind(@id), DefKind.@expected);\n"):"";
  const render=(parts:TemplateStringsArray,...values:string[])=>parts.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  a.data=[typeName(a.message[0])+"Data"];
  return render`import { ExtendUnord, UnordSet, Diag, DiagCtxtHandle, Diagnostic, Level, DefKind, LocalDefId, @lint, TyCtxt, Span, debug, Loc, debug_assert_eq } from ${q(ctx.relative(scope,"imports"))};

interface @data<@life> {
    @tcx: TyCtxt<@life>,
    @span: Span,
}

class @message<@life> implements Diagnostic {
    constructor(private self: @data<@life>) {}
    into_diag<@l>(@dcx: DiagCtxtHandle<@l>, @level: Level, $at: Loc): Diag<@l> {
        const { self } = this;
        let { @tcx, @span } = self;
        const @snippet = @tcx.@session.@source().@lookup(@span);
        if (@snippet.ok) {
            return Diag.new(@dcx, @level, ${format}, $at);
        } else {
            return Diag.new(@dcx, @level, ${q(plain)}, $at);
        }
    }
}

export function @check(@tcx: TyCtxt<unknown>, unit: void) {
    let @used = UnordSet.default<LocalDefId>();

${notes.length?indent(notes.join("\n"))+"\n":""}    for (const @item of @tcx.@owners()) {
        let @list = @tcx.@imports(@item);
        debug(${q(event)})?.(@item, @list);
        @used.extend_unord(@list.items().copied());
    }

    for (const @id of @tcx.@resolve(undefined).@candidates.iter()) {
${assertion}        if (@tcx.@visibility(@id).@public()) {
            continue;
        }
        if (@used.contains(@id)) {
            continue;
        }
        let @span = @tcx.@spanOf(@id);
        if (@span.@dummy()) {
            continue;
        }
        @tcx.@emit(
            @lint,
            @tcx.@hir(@id),
            @span,
            new @message({ @tcx, @span }),
        );
    }
}
`;
}

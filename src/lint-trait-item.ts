import {functionComments} from "./split-record";
// Borrowed trait function signatures and multipart suggestions. The
// compiler owns the HIR, visibility queries, source map and diagnostic sink.
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {passBindings,type Handler} from "./lint-block";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";
const quote=(s:string)=>JSON.stringify(s);

function inputs(s:RecordScope,helper:RecordScope,cx:RecordScope,hir:RecordScope,flag:string){
  need(hir===helper.find(["hir","FnSig"])?.owner&&hir===helper.find(["hir","TraitFn"])?.owner&&
    hir.find(["Span"])?.owner===helper.find(["Span"])?.owner&&hir.find(["LocalDefId"])?.owner===helper.find(["LocalDefId"])?.owner,"shared HIR inputs");
  for(const text of [
    "pub kind:TraitItemKind<'hir>,","pub owner_id:OwnerId,","pub fn hir_id(&self)->HirId",
    "Fn(FnSig<'hir>,TraitFn<'hir>),","Provided(BodyId),","pub header:FnHeader,","pub decl:&'hir FnDecl<'hir>,",
    "pub asyncness:IsAsync,","Async(Span),","pub output:FnRetTy<'hir>,","Return(&'hir Ty<'hir>),",
    "OpaqueDef(&'hir OpaqueTy<'hir>),","pub def_id:LocalDefId,","pub bounds:GenericBounds<'hir>,",
    "Trait(PolyTraitRef<'hir>),","pub trait_ref:TraitRef<'hir>,","pub path:&'hir Path<'hir>,",
    "pub segments:&'hir [PathSegment<'hir>],","pub args:Option<&'hir GenericArgs<'hir>>,",
    "pub constraints:&'hir [AssocItemConstraint<'hir>],","pub fn ty(self)->Option<&'hir Ty<'hir>>",
    "expect_opaque_ty,&'hir OpaqueTy<'hir>,Node::OpaqueTy(n),n;","pub value:&'hir Expr<'hir>,","pub span:Span,"
  ])signature(hir,text);
  const tcx=definition(helper,"TyCtxt","struct","rustc_middle::ty::context");
  need(tcx===cx.find(["TyCtxt"])?.owner,"shared type context");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(tcx,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a> Diagnostic<'a>,)");
  signature(tcx,"pub sess:&'tcx Session,");
  signature(tcx,"pub fn features(self)->&'tcx rustc_feature::Features");
  const features=definition(s,"rustc_feature::Features","struct","rustc_feature::unstable");
  signature(features,"(unstable,"+flag+",");
  signature(tcx.parent?.()?.parent?.()?.child("queries"),"query effective_visibilities(_:())->&'tcx EffectiveVisibilities");
  signature(s.find(["rustc_middle","middle","privacy","EffectiveVisibilities"])?.owner,"pub fn is_reachable(&self,id:LocalDefId)->bool");
  const map=tcx.parent?.()?.parent?.()?.child("hir")?.child("map");
  signature(map,"pub fn hir_node_by_def_id(self,id:LocalDefId)->Node<'tcx>");
  signature(map,"pub fn hir_body(self,id:BodyId)->&'tcx Body<'tcx>");
  signature(tcx.find(["Session"])?.owner,"pub fn source_map(&self)->&SourceMap");
  signature(s.find(["rustc_span","source_map","SourceMap"])?.owner,"pub fn span_extend_while_whitespace(&self,span:Span)->Span");
  const span=definition(helper,"BytePos","struct","rustc_span");
  for(const text of ["pub struct BytePos(pub u32);","pub fn with_lo(self,lo:BytePos)->Span","pub fn with_hi(self,hi:BytePos)->Span",
    "pub fn lo(self)->BytePos","pub fn hi(self)->BytePos","pub fn shrink_to_hi(self)->Span","pub fn shrink_to_lo(self)->Span","pub fn is_empty(self)->bool"])signature(span,text);
  need(["Option","Some","None","Vec","String","vec","format","ToOwned"].every(k=>helper.prelude(k))&&
    ["vec","format"].every(k=>!helper.macro([k])),"suggestion prelude");
}

const contracts=`export interface Span {
    is_empty(): boolean; shrink_to_lo(): Span; shrink_to_hi(): Span;
    lo(): number; hi(): number; with_lo(value: number): Span; with_hi(value: number): Span;
}
export type LocalDefId = unknown;
export namespace hir {
    type BodyId<T> = unknown;
    type TraitFn<T> = {tag:"Provided"; body:BodyId<T>} | {tag:"Required"; params:readonly unknown[]};
    type FnRetTy = {tag:"DefaultReturn"; span:Span} | {tag:"Return"; ty:{kind:
        {tag:"OpaqueDef"; opaq_def:{def_id:LocalDefId}} | {tag:"Other"; node:unknown}}};
    interface FnSig<T> {
        header:{asyncness:{tag:"Async";async_span:Span}|{tag:"NotAsync"}};
        decl:{output:FnRetTy};
    }
    interface GenericArgs {
        constraints:readonly {ty():{span:Span}|null}[];
    }
    type GenericBound = {tag:"Trait";trait_ref:{trait_ref:{path:{segments:readonly {args:GenericArgs|null}[]}}}}
        | {tag:"Outlives"|"Use";node:unknown};
}
export interface TyCtxt<T> {
    sess: {source_map(): {span_extend_while_whitespace(span:Span):Span}};
    hir_node_by_def_id(id:LocalDefId): {expect_opaque_ty():{bounds:readonly hir.GenericBound[]}};
    hir_body(id:hir.BodyId<T>): {value:{span:Span}};
}
`;
function suggestion(ctx:RecordIndex,compat:string,owner:RecordScope,id:string){
  const d=owner.source().items.get(id);
  need(d?.row[d.start]==="fn"&&d.start===1&&d.row[0]==="pub","public free helper");
  const a:Capture={id},literals:Row=[];
  const row=d.row.map(t=>{
    const value=stringToken(t);if(value===undefined)return t;
    literals.push(value);return '"$'+(literals.length-1)+'"';
  });
  requireShape(row,`pub fn @id<'@lt>(@cx:TyCtxt<'@lt>,@sig:hir::FnSig<'@lt>,@body:hir::TraitFn<'@lt>,@op:LocalDefId,@add:&str,)->Option<Vec<(Span,String)>>{
    let hir::IsAsync::Async(@span)=@sig.header.asyncness else{return None;};
    let @span=@cx.sess.source_map().span_extend_while_whitespace(@span);
    let @future=@cx.hir_node_by_def_id(@op).expect_opaque_ty();
    let [hir::GenericBound::Trait(@ref)]=@future.bounds else{return None;};
    let Some(hir::PathSegment{args:Some(@args),..})=@ref.trait_ref.path.segments.last()else{return None;};
    let Some(@ty)=@args.constraints.first().and_then(|@c|@c.ty())else{return None;};
    let mut @sugg=if @ty.span.is_empty(){
        vec![(@span,String::new()),(@ty.span,format!("$0"),),]
    }else{
        vec![(@ty.span.shrink_to_lo(),"$1".to_owned()),(@ty.span.shrink_to_hi(),format!("$2")),(@span,String::new()),]
    };
    if let hir::TraitFn::Provided(@inner)=@body{
        let @inner=@cx.hir_body(@inner);
        let @bs=@inner.value.span;
        let @mid=@bs.with_lo(@bs.lo()+BytePos(1)).with_hi(@bs.hi()-BytePos(1));
        if @mid.is_empty(){@sugg.push((@mid,"$3".to_owned()));}
        else{@sugg.extend([(@mid.shrink_to_lo(),"$4".to_owned()),(@mid.shrink_to_hi(),"$5".to_owned()),]);}
    }
    Some(@sugg)
  }`,a);
  if(a.body===a.inner)a.inner=a.body+"2";
  distinct([a.id,a.cx,a.sig,a.body,a.op,a.add,a.span,a.future,a.ref,a.args,a.ty,a.sugg,a.inner,a.bs,a.mid,"segments","Some","None","BytePos"]);
  function format(i:number){
    const end="{"+a.add+"}",s=literals[i];
    need(s.endsWith(end)&&!/[{}]/.test(s.slice(0,-end.length)),"single format argument");
    return quote(s.slice(0,-end.length))+" + "+a.add;
  }
  const {docs,notes}=functionComments(owner,d.row.slice(d.start));
  const dep=ctx.inputs(owner,contracts);
  const ts=['import type { hir, TyCtxt, LocalDefId, Span } from '+quote(dep)+';',
    'import { BytePos, Option, Vec, None, Some } from '+quote(compat)+';',
    "",...docs,...[...notes.values()].flat(),
    substitute(`export function @id<$@lt>(
    @cx: TyCtxt<$@lt>, @sig: hir.FnSig<$@lt>, @body: hir.TraitFn<$@lt>,
    @op: LocalDefId, @add: string,
): Option<Vec<[Span, string]>> {
    if (@sig.header.asyncness.tag !== "Async") {
        return None;
    }
    let @span = @cx.sess.source_map().span_extend_while_whitespace(@sig.header.asyncness.async_span);
    let @future = @cx.hir_node_by_def_id(@op).expect_opaque_ty();
    if (@future.bounds.length !== 1 || @future.bounds[0].tag !== "Trait") {
        return None;
    }
    let @ref = @future.bounds[0].trait_ref;
    const segments = @ref.trait_ref.path.segments;
    let @args = segments[segments.length - 1]?.args;
    if (!@args) {
        return None;
    }
    let @ty = @args.constraints[0]?.ty();
    if (!@ty) {
        return None;
    }

    let @sugg: Vec<[Span, string]> = @ty.span.is_empty() ? [
        [@span, ""],
        [@ty.span, #0],
    ] : [
        [@ty.span.shrink_to_lo(), #1],
        [@ty.span.shrink_to_hi(), #2],
        [@span, ""],
    ];

    if (@body.tag === "Provided") {
        let @inner = @cx.hir_body(@body.body);
        let @bs = @inner.value.span;
        let @mid = @bs.with_lo(@bs.lo() + BytePos(1)).with_hi(@bs.hi() - BytePos(1));
        if (@mid.is_empty()) {
            @sugg.push([@mid, #3]);
        } else {
            @sugg.push(
                [@mid.shrink_to_lo(), #4],
                [@mid.shrink_to_hi(), #5],
            );
        }
    }
    return Some(@sugg);
}`,a).replace(/#([0-5])/g,(_,k)=>k==="0"||k==="2"?format(+k):quote(literals[+k])),""].join("\n");
  checkSimilarity(owner.id+"::"+id,d.row.join(" "),ts);
  return ctx.provide(owner,"desugar",ts);
}
export function traitItemLint(index:RecordIndex,compat:string,hir:RecordScope,owner:RecordScope,cx:RecordScope,provider:()=>string,
  {key,name,fn,trait,params,docs,notes,def,body}:Handler,uses:Use[],lt:string){
  const scope=index.scope,a:Capture={key,name,fn,trait,lt,ctx:params.context,cx:params.cx,item:params.arg,hir:params.module};
  const strings:Row=[];
  const row=body.filter(t=>{if(!t.startsWith("//"))return true;notes.push(t);return false;}).map(t=>{
    const text=stringToken(t);if(text===undefined)return t;
    strings.push(text);return '"$"';
  });
  requireShape(row,`if let @hir::TraitItemKind::Fn(@sig,@body)=@item.kind&&let @hir::IsAsync::Async(@span)=@sig.header.asyncness{
    if @cx.tcx.features().@flag(){return;}
    if !@cx.tcx.effective_visibilities(()).is_reachable(@item.owner_id.def_id){return;}
    let @hir::FnRetTy::Return(@hir::Ty{kind:@hir::TyKind::OpaqueDef(@op,..),..})=@sig.decl.output else{return;};
    let @sugg=@id(@cx.tcx,@sig,@body,@op.def_id,"$",);
    @cx.tcx.emit_node_span_lint(@key,@item.hir_id(),@span,@diag{sugg},);
  }`,a);
  const level=/new Lint\("[^"]+", Level\.(\w+),/.exec(def)?.[1];
  need(level&&strings.length===1&&a.sugg==="sugg","lint level and suggestion literal");
  const imported=[a.hir,"declare_lint","declare_lint_pass",a.id,a.diag,a.ctx,trait];
  distinct([...imported,key,name,a.cx,a.item,a.sig,a.body,a.span,a.op,a.sugg,level,"record"]);
  const expected=new Set(imported);
  need(uses.every(u=>expected.delete(u.local))&&!expected.size,"trait lint imports");
  const helper=scope.find([a.id]);
  need(helper?.kind==="fn"&&helper.owner.local&&helper.owner!==scope&&helper.name===a.id,"suggestion provider");
  inputs(scope,helper.owner,cx,hir,a.flag);
  const diagnostic=scope.find([a.diag]);
  need(diagnostic?.kind==="struct"&&diagnostic.owner.local&&diagnostic.name===a.diag,"suggestion diagnostic");
  signature(diagnostic.owner,"struct "+a.diag+"{pub sugg:Option<Vec<(Span,String)>>,}");
  signature(diagnostic.owner,"impl<'a> Diagnostic<'a> for "+a.diag+"{fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>");
  const callee=suggestion(index,compat,helper.owner,a.id);
  const spec=provider(),bindings=passBindings(index,owner,spec,compat);
  index.provide(scope,"imports",[
    'import type { '+a.id+' } from '+quote(callee)+';',
    'import type { Lint } from '+quote(spec)+';',
    'import { Level } from '+quote(bindings)+';',
    'export { declare_lint, declare_lint_pass } from '+quote(bindings)+';',
    'export { record } from '+quote(compat)+';',
    'export const '+level+' = Level.'+level+';',
    substitute(`type Args<T> = Parameters<typeof @id<T>>;
type Ctx<T> = Args<T>[0];
export namespace @hir {
    export interface TraitItem<T> {
        owner_id: {def_id: Args<T>[3]};
        hir_id(): unknown;
        kind: {tag:"Fn";sig:Args<T>[1];body:Args<T>[2]} | {tag:"Type"|"Const";node:unknown};
    }
}
export interface @diag { sugg: ReturnType<typeof @id> }
export interface @ctx<T> {
    tcx: Ctx<T> & {
        features(): {@flag():boolean};
        effective_visibilities(unit: []): {is_reachable(id:Args<T>[3]):boolean};
        emit_node_span_lint(lint:Lint,id:unknown,span:NonNullable<@diag["sugg"]>[number][0],diag:@diag):void;
    };
}
export interface @trait {
    name(): string;
    get_lints(): Lint[];
    @fn<T>(@cx:@ctx<T>, @item:@hir.TraitItem<T>):void;
}`,a),""
  ].join("\n"));
  return ['import { '+a.id+' } from '+quote(callee)+';',
    'import { '+[a.hir,"declare_lint",level,"declare_lint_pass",a.diag,a.ctx,trait,"record"].join(", ")+' } from '+quote(index.relative(scope,"imports"))+';',
    "",...docs,def.replace("new Lint(","declare_lint(").replace("Level."+level,level),"",...notes,
    "export class "+name+" extends declare_lint_pass("+quote(name)+", ["+key+"]) implements "+trait+" {",
    substitute(`    @fn<$@lt>(@cx: @ctx<$@lt>, @item: @hir.TraitItem<$@lt>) {
        if (@item.kind.tag === "Fn") {
            let { sig: @sig, body: @body } = @item.kind;
            if (@sig.header.asyncness.tag === "Async") {
                let { async_span: @span } = @sig.header.asyncness;
                if (@cx.tcx.features().@flag()) {
                    return;
                }
                if (!@cx.tcx.effective_visibilities([]).is_reachable(@item.owner_id.def_id)) {
                    return;
                }
                if (@sig.decl.output.tag !== "Return" || @sig.decl.output.ty.kind.tag !== "OpaqueDef") {
                    return;
                }
                let { opaq_def: @op } = @sig.decl.output.ty.kind;
                let @sugg = @id(@cx.tcx, @sig, @body, @op.def_id, BOUNDS,);
                @cx.tcx.emit_node_span_lint(@key, @item.hir_id(), @span, record<@diag>({ sugg }),);
            }
        }
    }
}`,a).replace(/\b(sig|body|async_span|opaq_def): \1\b/g,"$1").replace("BOUNDS",()=>quote(strings[0])),""].join("\n");
}

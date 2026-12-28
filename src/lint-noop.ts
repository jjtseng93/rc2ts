// Classify a resolved method and emit one of several diagnostics. The
// instance query and its type visitor are real, separately scored callee
// projections. Interned types from one TyCtxt use reference identity.
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {instanceResolution} from "./instance-resolution";
import type {Row} from "./item-syntax";
import {passBindings} from "./lint-block";
import {signature,variantTags} from "./lint-handler";
import {diagnosticAlternatives} from "./lint-queries";
import {MethodSyntax} from "./method-syntax";
import {decl,formals} from "./receiver-types";
import {recordFields} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {markedValues} from "./type-visitation";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);
type Pass={name:string;keys:Row;statics:{key:string;docs:Row;def:string}[];notes:Row};

function diagnostic(s:RecordScope,id:string,fields:Record<string,string>){
  const b=binding(s,id,"struct");
  need(b.owner.id==="rustc_lint::diagnostics"&&decl(b).attrs.some(r=>r.join("")==="derive(Diagnostic)"),"derived diagnostic");
  const f=recordFields(decl(b).row.slice(formals(b).end+1,-1),r=>r[0]==="suggestion");
  need(f.size===Object.keys(fields).length&&[...f.values()].every(v=>s.accessible(b.owner,v.vis)&&!v.initial),"diagnostic visibility");
  for(const [name,expected] of Object.entries(fields))requireShape(f.get(name)?.type??[],expected,{});
}

function validate(s:RecordScope){
  const cx=definition(s,"LateContext","struct","rustc_lint::context");
  definition(s,"LintContext","trait",cx.id);
  const hir=definition(s,"Expr","struct","rustc_hir::hir");
  definition(s,"ExprKind","enum",hir.id);
  signature(hir,"pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
  signature(hir,"MethodCall(&'hir PathSegment<'hir>,&'hir Expr<'hir>,&'hir [Expr<'hir>],Span),");
  signature(hir,"pub struct PathSegment<'hir>{pub ident:Ident,");
  const span=hir.find(["Span"])?.owner;
  signature(span,"pub fn from_expansion(self)->bool");
  for(const text of ["pub fn shrink_to_lo(self)->Span","pub fn with_lo(self,lo:BytePos)->Span","pub fn hi(self)->BytePos"])signature(span?.parent?.(),text);
  for(const text of ["pub fn typing_env(&self)->TypingEnv<'tcx>","pub tcx:TyCtxt<'tcx>,","pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>",
    "fn emit_span_lint<S:Into<MultiSpan>>(&self,lint:&'static Lint,span:S,decorator:impl for<'a>Diagnostic<'a>,)"])signature(cx,text);
  const tcx=cx.find(["TyCtxt"])?.owner,results=cx.find(["ty","TypeckResults"])?.owner;
  for(const text of ["pub fn type_dependent_def(&self,id:HirId)->Option<(DefKind,DefId)>",
    "pub fn node_args(&self,id:HirId)->GenericArgs<'tcx>","pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>",
    "pub fn expr_ty_adjusted(&self,expr:&hir::Expr<'_>)->Ty<'tcx>",
    "pub fn expr_adjustments(&self,expr:&hir::Expr<'_>)->&[ty::adjustment::Adjustment<'tcx>]"])signature(results,text);
  signature(tcx,"pub fn get_diagnostic_name(self,id:DefId)->Option<Symbol>");
  signature(tcx?.find(["crate","queries"])?.owner.child("queries"),"query def_span(def_id:DefId)->Span");
  const adj=definition(s,"Adjust","enum","rustc_middle::ty::adjustment");
  definition(s,"DerefAdjustKind","enum",adj.id);
  signature(adj,"pub struct Adjustment<'tcx>{pub kind:Adjust,");
  signature(adj,"Deref(DerefAdjustKind),");signature(adj,"Overloaded(OverloadedDeref),");
  const ty=definition(s,"ty::Ty","struct","rustc_middle::ty");
  signature(ty,"pub fn trait_of_assoc(self,def_id:DefId)->Option<DefId>");
  signature(ty,"pub struct Ty<'tcx>(Interned<'tcx,WithCachedTypeInfo<TyKind<'tcx>>>);");
  need(decl(binding(ty,"Ty","struct")).attrs.some(r=>r[0]==="derive"&&r.includes("PartialEq")),"interned type equality");
  signature(ty.find(["Interned"])?.owner,"impl<'a,T> PartialEq for Interned<'a,T>{#[inline] fn eq(&self,other:&Self)->bool{ptr::eq(self.0,other.0)}}");
  signature(ty.child("util"),"pub fn peel_refs(self)->Ty<'tcx>");
  signature(ty.child("adt"),"pub fn did(self)->DefId");
  signature(ty.child("normalize_erasing_regions"),"pub fn normalize_erasing_regions<T>(self,typing_env:ty::TypingEnv<'tcx>,value:Unnormalized<'tcx,T>,)->T");
  const def=definition(s,"DefKind","enum","rustc_hir::def");
  signature(def,"AssocFn,");
  signature(def.find(["DefId"])?.owner,"pub fn is_local(self)->bool");
  const sty=definition(s,"Unnormalized","type",ty.id+"::sty");
  definition(s,"ty::TyKind","type",sty.id);
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(sty,"pub type Unnormalized<'tcx,T>=ir::Unnormalized<TyCtxt<'tcx>,T>;");
  const types=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  signature(types,"Adt(I::AdtDef,I::GenericArgs),");
  const marker=definition(sty,"ir::Unnormalized","struct","rustc_type_ir::unnormalized");
  const instance=definition(s,"ty::Instance","struct",ty.id+"::instance");
  signature(instance,"pub fn def_id(&self)->DefId{self.def.def_id()}");
  return {hir,adj,types,marker,instance};
}

function analyze(s:RecordScope,pass:Pass,row:Row){
  const symbols=new Map<string,string>(),groups:Row=[],notes:Row[]=[],plain:Row=[];
  const capture=(id:string)=>{
    const v=s.find(["sym",id])?.symbolValue;
    need(v!==undefined,"diagnostic item");symbols.set(id,v);
  };
  let pending:Row=[];
  for(const t of row){
    if(t.startsWith("//"))pending.push(t);
    else{
      if(pending.length){notes.push(pending);pending=[];}
      plain.push(t);
    }
  }
  const c=new MethodSyntax(plain),body:Row=[];
  need(!plain.includes("#"),"unexpected tokens in match");
  while(c.peek()!==undefined){
    if(c.accept("matches","!","(")&&c.peek()!==undefined){
      body.push("matches","!","(",c.take());
      if(c.accept(",")){
        const args=diagnosticAlternatives(c,capture);
        body.push(",","#",String(groups.length),")");c.need(")");
        groups.push(args.join(", "));
      }
    }else body.push(c.take());
  }
  const a:Capture={pass:pass.name};
  requireShape(body,`impl<'@lt> LateLintPass<'@lt> for @pass{
    fn check_expr(&mut self,@cx:&LateContext<'@lt>,@expr:&'@lt Expr<'_>){
      let ExprKind::MethodCall(@call,@receiver,_,@call_span)=&@expr.kind else{return;};
      if @call_span.from_expansion(){return;}
      let Some((DefKind::AssocFn,@did))=@cx.typeck_results().type_dependent_def(@expr.hir_id)else{return;};
      let Some(@trait_id)=@cx.tcx.trait_of_assoc(@did)else{return};
      let Some(trait_)=@cx.tcx.get_diagnostic_name(@trait_id)else{return};
      if !matches!(trait_,#0){return;};
      let @args=@cx.tcx.normalize_erasing_regions(@cx.typing_env(),Unnormalized::new_wip(@cx.typeck_results().node_args(@expr.hir_id)),);
      let Ok(Some(@i))=ty::Instance::try_resolve(@cx.tcx,@cx.typing_env(),@did,@args)else{return;};
      let Some(@name)=@cx.tcx.get_diagnostic_name(@i.def_id())else{return};
      if !matches!(@name,#1){return;}
      let @receiver_ty=@cx.typeck_results().expr_ty(@receiver);
      let @expr_ty=@cx.typeck_results().expr_ty_adjusted(@expr);
      let @adjustments=@cx.typeck_results().expr_adjustments(@receiver);
      if @adjustments.iter().any(|@adj|matches!(@adj.kind,Adjust::Deref(DerefAdjustKind::Overloaded(_)))){return;}
      let @expr_span=@expr.span;
      let @span=@expr_span.with_lo(@receiver.span.hi());
      let orig_ty=@expr_ty.peel_refs();
      if @receiver_ty==@expr_ty{
        let suggest_derive=match orig_ty.kind(){ty::Adt(@def,_)if @def.did().is_local()=>{Some(@cx.tcx.def_span(@def.did()).shrink_to_lo())}_=>None,};
        @cx.emit_span_lint(@same,@span,@suggestion{method:@call.ident,orig_ty,trait_,label:@span,suggest_derive,},);
      }else{
        let @unadjusted=@cx.typeck_results().expr_ty(@expr);
        match @name{
          sym::@skip=>return,
          sym::@first=>@cx.emit_span_lint(@double,@span,@diag1{ty:@unadjusted},),
          sym::@second=>@cx.emit_span_lint(@double,@span,@diag2{ty:@unadjusted},),
          _=>return,
        }
      }
    }
  }`,a);
  need(groups.length===2&&pass.keys.includes(a.same)&&pass.keys.includes(a.double)&&pass.keys.length===2,"lint keys");
  for(const k of [a.skip,a.first,a.second])capture(k);
  diagnostic(s,a.suggestion,{method:"Ident",orig_ty:"Ty<'@lt>",trait_:"Symbol",label:"Span",suggest_derive:"Option<Span>"});
  for(const k of [a.diag1,a.diag2])diagnostic(s,k,{ty:"Ty<'@lt>"});
  return {a,symbols,groups,notes,pending};
}

function render(a:Capture,keys:Row,groups:Row,notes:Row[]){
  const code=substitute(`export class @pass<$@lt> extends declare_lint_pass("@pass", [${keys.join(", ")}]) implements LateLintPass<$@lt> {
    check_expr(@cx: LateContext<$@lt>, @expr: Expr<$@lt>) {
        if (@expr.kind.tag !== ExprKind.MethodCall) return;
        let { call: @call, receiver: @receiver, call_span: @call_span } = @expr.kind;
        if (@call_span.from_expansion()) {
            return;
        }
        let assoc = @cx.typeck_results().type_dependent_def(@expr.hir_id);
        if (!assoc || assoc[0] !== DefKind.AssocFn) return;
        let @did = assoc[1];
        let @trait_id = @cx.tcx.trait_of_assoc(@did);
        if (@trait_id == null) return;
        let trait_ = @cx.tcx.get_diagnostic_name(@trait_id);
        if (trait_ == null) return;
        if (!matches(trait_, ${groups[0]})) {
            return;
        }
        let @args = @cx.tcx.normalize_erasing_regions(
            @cx.typing_env(),
            Unnormalized.new_wip(@cx.typeck_results().node_args(@expr.hir_id)),
        );
        let result = ty.Instance.try_resolve(@cx.tcx, @cx.typing_env(), @did, @args);
        if (!result.ok || result.value == null) return;
        let @i = result.value;
        let @name = @cx.tcx.get_diagnostic_name(@i.def_id());
        if (@name == null) return;
        if (!matches(@name, ${groups[1]})) {
            return;
        }
        let @receiver_ty = @cx.typeck_results().expr_ty(@receiver);
        let @expr_ty = @cx.typeck_results().expr_ty_adjusted(@expr);
        let @adjustments = @cx.typeck_results().expr_adjustments(@receiver);
        if (@adjustments.some(@adj => @adj.kind.tag === Adjust.Deref && @adj.kind.deref.tag === DerefAdjustKind.Overloaded)) {
            return;
        }
        let @expr_span = @expr.span;
        let @span = @expr_span.with_lo(@receiver.span.hi());
        let orig_ty = @expr_ty.peel_refs();
        if (@receiver_ty === @expr_ty) {
            let kind = orig_ty.kind();
            let suggest_derive = kind.tag === ty.Adt && kind.def.did().is_local()
                ? @cx.tcx.def_span(kind.def.did()).shrink_to_lo() : null;
            @cx.emit_span_lint(
                @same,
                @span,
                @suggestion({
                    method: @call.ident,
                    orig_ty,
                    trait_,
                    label: @span,
                    suggest_derive,
                }),
            );
        } else {
            let @unadjusted = @cx.typeck_results().expr_ty(@expr);
            switch (@name) {
                case sym.@skip: return;
                case sym.@first: return @cx.emit_span_lint(
                    @double, @span, @diag1({ ty: @unadjusted }),
                );
                case sym.@second: return @cx.emit_span_lint(
                    @double, @span, @diag2({ ty: @unadjusted }),
                );
                default: return;
            }
        }
    }
}`,a);
  const anchors=["if ("+a.expr+".kind.tag","let assoc =","let result =","let "+a.name+" =","if ("+a.adjustments+".some",
    "let "+a.unadjusted+" =","case sym."];
  const lines=code.split("\n").flatMap(line=>{
    const t=line.trimStart(),pad=line.slice(0,line.length-t.length);
    if(!t.startsWith(anchors[0]??"###"))return [line];
    anchors.shift();
    return [...(notes.shift()??[]).map(c=>pad+c),line];
  });
  return [...lines,...notes.flat()];
}

export function noopLint(ctx:RecordIndex,compat:string,owner:RecordScope,provider:()=>string,pass:Pass,uses:Use[],row:Row,method:(fn:string)=>void){
  const s=ctx.scope,{a,symbols,groups,notes,pending}=analyze(s,pass,row);
  method("check_expr");
  const {hir,adj,marker,types,instance}=validate(s);
  const allowed=new Set(["DefKind","Expr","ExprKind","declare_lint","declare_lint_pass","ty","Unnormalized","Adjust",
    "DerefAdjustKind","sym",a.suggestion,a.diag1,a.diag2,"LateContext","LateLintPass","LintContext"]);
  need(uses.every(u=>allowed.delete(u.local))&&!allowed.size,"instance bindings");
  const names=uses.map(u=>u.local).filter(k=>k!=="LintContext"),levels=new Set<string>();
  const statics=pass.statics.flatMap(({def,docs})=>{
    const level=/new Lint\("[^"]+", Level\.(\w+),/.exec(def)?.[1];
    need(level,"lint level");levels.add(level);
    return [...docs,def.replace("new Lint(","declare_lint(").replace("Level."+level,level),""];
  });
  names.push(...levels,"matches");
  distinct([...names,...pass.keys,pass.name,a.cx,a.expr,a.call,a.receiver,a.call_span,a.did,a.trait_id,a.args,a.i,
    a.name,a.receiver_ty,a.expr_ty,a.adjustments,a.adj,a.expr_span,a.span,a.def,a.unadjusted,
    "kind","trait_","orig_ty","suggest_derive","assoc","result","Level","Instance","TyKind","TyCtxt","Span","Ty","Lint"]);
  const spec=provider(),shared=passBindings(ctx,owner,spec,compat);
  const m=markedValues(marker,"new_wip"),unnormalized=ctx.provide(marker,"constructors",m.ts),r=instanceResolution(ctx,instance);
  ctx.provide(s,"imports",[
    "import { Level, type Lint } from "+quote(spec)+";",
    "export { matchesTag as matches } from "+quote(compat)+";",
    "export { declare_lint, declare_lint_pass } from "+quote(shared)+";",
    ...[...levels].map(id=>"export const "+id+" = Level."+id+";"),
    "export const sym = {",...[...symbols].map(([k,v])=>"    "+k+": "+quote(v)+","),"} as const;",
    "import * as Instance from "+quote(r.spec)+";",
    "import { Unnormalized } from "+quote(unnormalized)+";",
    "import { DefKind, type TyCtxt, type GenericArgs, type TypingEnv, type DefId } from "+quote(r.inputs)+";",
    "export { DefKind, Unnormalized };",
    variantTags(hir,"ExprKind"),variantTags(types,"TyKind"),variantTags(adj,"Adjust"),variantTags(adj,"DerefAdjustKind"),
    "export const ty = { Adt: TyKind.Adt, Instance } as const;",
    `export interface Span {
    from_expansion():boolean;
    hi():number;
    with_lo(n:number):Span;
    shrink_to_lo():Span;
}
export interface Expr<T> {
    hir_id: unknown;
    span: Span;
    kind: {tag:ExprKind.MethodCall;call:{ident:unknown};receiver:Expr<T>;args:readonly Expr<T>[];call_span:Span}
        | {tag:Exclude<ExprKind,ExprKind.MethodCall>;node:unknown};
}
export interface Ty {
    peel_refs():Ty;
    kind(): {tag:TyKind.Adt;def:{did():{is_local():boolean}};args:unknown}
        | {tag:Exclude<TyKind,TyKind.Adt>;node:unknown};
}
export interface Adjustment {
    kind: {tag:Adjust.Deref;deref:{tag:DerefAdjustKind;node:unknown}}|{tag:Exclude<Adjust,Adjust.Deref>;node:unknown};
}
interface Suggestion { method:unknown; orig_ty:Ty; trait_:string; label:Span; suggest_derive:Span|null }
interface DoubleRef { ty:Ty }
class DiagnosticData<K extends string,T,S> {
    constructor(readonly tag:K,readonly ty:T,readonly method:unknown,readonly orig_ty:T,readonly trait_:string|null,
        readonly label:S,readonly suggest_derive:Span|null){}
}
export function ${a.suggestion}(d:Suggestion) {
    return new DiagnosticData("${a.suggestion}", null, d.method, d.orig_ty, d.trait_, d.label, d.suggest_derive);
}
${[a.diag1,a.diag2].map(name=>"export function "+name+"(d:DoubleRef) { return new DiagnosticData("+quote(name)+", d.ty, null, null, null, null, null); }").join("\n")}
export type Diagnostic = ReturnType<typeof ${a.suggestion} | typeof ${a.diag1} | typeof ${a.diag2}>;
export interface LateContext<T> {
    tcx: TyCtxt<T> & {
        trait_of_assoc(did:DefId): DefId|null;
        get_diagnostic_name(did:DefId): string|null;
        normalize_erasing_regions(env:TypingEnv<T>,value:Unnormalized<TyCtxt<T>,GenericArgs<T>>): GenericArgs<T>;
        def_span(did:DefId):Span;
    };
    typeck_results(): {
        type_dependent_def(id:unknown): [DefKind,DefId]|null;
        node_args(id:unknown): GenericArgs<T>;
        expr_ty(expr:Expr<T>): Ty;
        expr_ty_adjusted(expr:Expr<T>): Ty;
        expr_adjustments(expr:Expr<T>): readonly Adjustment[];
    };
    typing_env(): TypingEnv<T>;
    emit_span_lint(lint:Lint,span:Span,diag:Diagnostic):void;
}
export interface LateLintPass<T> {check_expr(cx:LateContext<T>,expr:Expr<T>):void}`
  ].join("\n"));
  return ["import { "+names.join(", ")+" } from "+quote(ctx.relative(s,"imports"))+";","",...statics,...pass.notes,
    ...render(a,pass.keys,groups,notes),...pending,""].join("\n");
}

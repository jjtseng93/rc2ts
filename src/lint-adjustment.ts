// Borrowed adjustments and place projections must be evaluated in Rust
// order. A method attribute is read only after the raw pointer check.
import {definition,distinct} from "./expansion-bridge";
import {attributeTag} from "./lint-find";
import {passBindings,type Handler} from "./lint-block";
import {signature,variantTags} from "./lint-handler";
import type {Row} from "./item-syntax";
import {decl,formals} from "./receiver-types";
import {recordFields,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";
const quote=(s:string)=>JSON.stringify(s);

function diagnostics(s:RecordScope,a:Capture){
  const main=definition(s,a.diag,"struct","rustc_lint::diagnostics");
  for(const [name,fields] of [
    [a.diag,{raw_ptr_span:"Span",raw_ptr_ty:"Ty<'@d>",origin:"@origin<'@d>",method:"Option<@method>",suggestion:"@suggestion"}],
    [a.method,{def_span:"Span",method_name:"Symbol"}],
    [a.suggestion,{mutbl:"&'static str",deref:"&'static str",start_span:"Span",end_span:"Span"}]
  ] as [string,Record<string,string>][]){
    const b=s.find([name]),derived=name===a.diag?"Diagnostic":"Subdiagnostic";
    need(b?.name===name&&b.kind==="struct"&&b.owner===main&&decl(b).attrs.some(r=>r.join("")==="derive("+derived+")"),"derived diagnostic");
    const f=recordFields(decl(b).row.slice(formals(b).end+1,-1),r=>["label","primary_span","suggestion_part","subdiagnostic"].includes(r[0]));
    need(f.size===Object.keys(fields).length&&[...f.values()].every(v=>s.accessible(main,v.vis)),"diagnostic visibility");
    for(const [k,type] of Object.entries(fields))requireShape(f.get(k)?.type??[],type,a);
  }
  const b=s.find([a.origin]);
  need(b?.name===a.origin&&b.kind==="enum"&&b.owner===main&&decl(b).attrs.some(r=>r.join("")==="derive(Subdiagnostic)"),"origin diagnostic");
  const v=variants(decl(b).row.slice(formals(b).end+1,-1),r=>["note","primary_span"].includes(r[0]));
  const single=v.get(a.single),ref=v.get(a.ref)?.fields;
  need(v.size===2&&single&&!single.tuple&&!single.fields&&ref?.size===2&&ref.get("autoref_span")?.type.join("")==="Span","origin cases");
  requireShape(ref.get("autoref_ty")?.type??[],"Ty<'@d>",a);
  return [...v.keys()].indexOf(a.ref);
}

function verify(s:RecordScope,hir:RecordScope,cx:RecordScope,a:Capture){
  const ast=definition(s,"BorrowKind","enum","rustc_ast::ast");
  definition(s,"UnOp","enum",ast.id);
  definition(s,"ExprKind","enum",hir.id);
  const mut=definition(s,"Mutability","enum","rustc_ast_ir");
  need(hir.find(["BorrowKind"])?.owner===ast&&hir.find(["UnOp"])?.owner===ast&&hir.find(["Mutability"])?.owner===mut,"expression operators");
  signature(ast,"pub enum BorrowKind{Ref,Raw,Pin,}");signature(ast,"pub enum UnOp{Deref,Not,Neg,}");
  signature(mut,"pub fn ref_prefix_str(self)->&'static str{match self{Mutability::Not=>\"&\",Mutability::Mut=>\"&mut \",}}");
  for(const clause of ["pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,","AddrOf(BorrowKind,Mutability,&'hir Expr<'hir>),",
    "Unary(UnOp,&'hir Expr<'hir>),","Field(&'hir Expr<'hir>,Ident),","Index(&'hir Expr<'hir>,&'hir Expr<'hir>,Span),",
    "MethodCall(&'hir PathSegment<'hir>,&'hir Expr<'hir>,&'hir [Expr<'hir>],Span),"])signature(hir,clause);
  const adj=definition(s,"Adjustment","struct","rustc_middle::ty::adjustment");
  definition(s,"OverloadedDeref","struct",adj.id);
  for(const name of ["Adjust","DerefAdjustKind","AutoBorrow"])definition(s,name,"enum",adj.id);
  for(const clause of ["pub kind:Adjust,","pub enum Adjust{NeverToAny,Deref(DerefAdjustKind),Borrow(AutoBorrow),Pointer(PointerCoercion),GenericReborrow(hir::Mutability),}",
    "pub enum DerefAdjustKind{Builtin,Overloaded(OverloadedDeref),Pin,}","pub struct OverloadedDeref{pub mutbl:hir::Mutability,pub span:Span,}",
    "pub enum AutoBorrow{Ref(AutoBorrowMutability),RawPtr(hir::Mutability),Pin(hir::Mutability),}",
    "impl From<AutoBorrowMutability>for hir::Mutability{fn from(m:AutoBorrowMutability)->Self{match m{AutoBorrowMutability::Mut{..}=>hir::Mutability::Mut,AutoBorrowMutability::Not=>hir::Mutability::Not,}}}"])signature(adj,clause);
  const span=hir.find(["Span"])?.owner.find(["crate","BytePos"])?.owner;
  for(const text of ["pub fn shrink_to_lo(self)->Span","pub fn shrink_to_hi(self)->Span","pub fn source_callsite(self)->Span"])signature(span,text);
  const tcx=cx.find(["TyCtxt"])?.owner,ty=tcx?.parent?.(),results=cx.find(["ty","TypeckResults"])?.owner;
  signature(cx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
  for(const text of ["pub fn type_dependent_def_id(&self,id:HirId)->Option<DefId>","pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>",
    "pub fn expr_ty_adjusted(&self,expr:&hir::Expr<'_>)->Ty<'tcx>","pub fn adjustments(&self)->LocalTableInContext<'_,Vec<ty::adjustment::Adjustment<'tcx>>>",
    "pub fn get(&self,id:HirId)->Option<&'a V>"])signature(results,text);
  signature(ty?.child("sty"),"pub fn is_raw_ptr(self)->bool");
  signature(ty,"pub fn item_name(self,id:impl IntoQueryKey<DefId>)->Symbol");
  signature(ty,"impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for DefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]");
  signature(ty?.parent?.()?.child("queries"),"query def_span(def_id:DefId)->Span");
  need(["Some","None","Option"].every(n=>s.prelude(n))&&s.primitive("bool"),"prelude");
  const tag=attributeTag(s,"find_attr",rustTokens(a.cx+".tcx,"+a.did+","+a.attr),a.cx,a.did,a.attr);
  return {ast,adj,tag,index:diagnostics(s,a)};
}

export function adjustmentLint(index:RecordIndex,compat:string,hir:RecordScope,owner:RecordScope,cx:RecordScope,provider:()=>string,h:Handler,uses:Use[],helpers:Row){
  const {name,key,trait,fn,params,def,body,docs,notes}=h;
  const s=index.scope,a:Capture={name,key,trait,fn,...params};
  const comments=new Map<string,Row>();
  const code=(r:Row)=>r.filter((t,i)=>{
    if(!t.startsWith("//"))return true;
    let j=i+1;
    while(r[j]?.startsWith("//"))j++;
    const k=r[j]==="fn"?r[j+1]:r[j]==="let"?r[j+2]:r[j]==="inner"?"call":
      r[j]==="&&"?(r[j+1]==="let"?(r[j+2]==="["?"one":"peel"):"ptr"):
      r[j]==="ExprKind"?"method":"place";
    comments.set(k,[...comments.get(k)??[],t]);return false;
  });
  requireShape(code(body),`let mut @raw=false;
    let @inner=match @arg.kind{
      ExprKind::AddrOf(BorrowKind::Raw,_,@inner)=>match @inner.kind{
        ExprKind::Unary(UnOp::Deref,@inner)=>{@raw=true;@inner}
        _=>return,
      },
      ExprKind::Index(@base,_,_)=>@base,
      ExprKind::MethodCall(_,@inner,_,_)=>{@inner}
      ExprKind::Field(@inner,_)=>@inner,
      _=>return,
    };
    let @ck=@cx.typeck_results();
    let @table=@ck.adjustments();
    if let Some(@adjs)=@table.get(@inner.hir_id)
      &&let @adjs=@peel(&**@adjs)
      &&let [@adj]=@adjs
      &&let Some((@mut,@over))=@borrowFn(@adj)
      &&let ExprKind::Unary(UnOp::Deref,@deref)=@place(@inner).kind
      &&@ck.expr_ty(@deref).is_raw_ptr()
      &&let @mid=match @arg.kind{
        ExprKind::MethodCall(..)=>@cx.typeck_results().type_dependent_def_id(@arg.hir_id),
        _=>None,
      }
      &&@mid.map(|@did|find_attr!(@cx.tcx,@did,@attr)).unwrap_or(true){
        @cx.emit_span_lint(@key,@arg.span.source_callsite(),@diag{
          raw_ptr_span:@deref.span,raw_ptr_ty:@ck.expr_ty(@deref),
          origin:if @over{@origin::@single}else{@origin::@ref{autoref_span:@inner.span,autoref_ty:@ck.expr_ty_adjusted(@inner),}},
          method:@mid.map(|@did|@method{def_span:@cx.tcx.def_span(@did),method_name:@cx.tcx.item_name(@did),}),
          suggestion:@suggestion{mutbl:@mut.ref_prefix_str(),deref:if @raw{"*"}else{""},start_span:@inner.span.shrink_to_lo(),end_span:@inner.span.shrink_to_hi(),},
        },)
      }`,a);
  requireShape(code(helpers),`fn @place<'@lt1>(mut @placeArg:&'@lt1 Expr<'@lt1>)->&'@lt1 Expr<'@lt1>{
    loop{match @placeArg.kind{
      ExprKind::Index(@b,@idx,_)=>@placeArg=&@b,
      ExprKind::Field(@e,_)=>@placeArg=&@e,
      _=>break @placeArg,
    }}
  }
  fn @peel<'@lt2>(mut @slice:&'@lt2 [Adjustment<'@lt2>])->&'@lt2 [Adjustment<'@lt2>]{
    while let [Adjustment{kind:Adjust::Deref(_),..},@end @@ ..]=@slice&&!@end.is_empty(){@slice=@end;}
    @slice
  }
  fn @borrowFn(Adjustment{kind,..}:&Adjustment<'_>)->Option<(Mutability,bool)>{
    match kind{
      &Adjust::Deref(DerefAdjustKind::Overloaded(OverloadedDeref{mutbl,..}))=>{Some((mutbl,true))}
      &Adjust::Borrow(AutoBorrow::Ref(mutbl))=>Some((mutbl.into(),false)),
      Adjust::NeverToAny|Adjust::Pointer(..)|Adjust::Deref(DerefAdjustKind::Builtin|DerefAdjustKind::Pin)
        |Adjust::GenericReborrow(..)|Adjust::Borrow(AutoBorrow::RawPtr(..)|AutoBorrow::Pin(..))=>None,
    }
  }`,a);
  const deps=verify(s,hir,cx,a);
  const names=["BorrowKind","UnOp","find_attr","Expr","ExprKind","Mutability","declare_lint","declare_lint_pass",
    "Adjust","Adjustment","AutoBorrow","DerefAdjustKind","OverloadedDeref",a.diag,a.method,a.origin,a.suggestion,"LateContext",trait];
  const allowed=new Set([...names,"LintContext"]);
  need(uses.every(u=>allowed.delete(u.local))&&!allowed.size&&fn==="check_expr"&&params.context==="LateContext","adjustment imports");
  const level=/new Lint\("[^"]+", Level\.(\w+),/.exec(def)?.[1];
  need(level,"lint level");names.push(level,a.attr,"Some","None","Option","matches");
  const base=[...names,name,key,a.place,a.peel,a.borrowFn,"Error"];
  distinct([...base,a.cx,a.arg,a.raw,a.inner,a.ck,a.table,a.adjs,a.adj,"borrow",a.mut,a.over,"kind",a.deref,a.mid,a.did]);
  distinct([...base,a.placeArg]);distinct([...base,a.slice,"i"]);
  const spec=provider(),shared=passBindings(index,owner,spec,compat);
  index.provide(s,"imports",[
    'import { find_attr, record } from '+quote(compat)+';',
    'import { Level, type Lint } from '+quote(spec)+';',
    'export { find_attr };',
    'export { matches, Option, Some, None } from '+quote(compat)+';',
    'export { declare_lint, declare_lint_pass } from '+quote(shared)+';',
    'export const '+level+' = Level.'+level+';',
    'export const '+a.attr+' = '+deps.tag+';',
    variantTags(deps.ast,"BorrowKind"),variantTags(deps.ast,"UnOp"),variantTags(hir,"ExprKind"),
    ...["Adjust","AutoBorrow","DerefAdjustKind"].map(id=>variantTags(deps.adj,id)),contracts(a,deps.index)
  ].join("\n"));
  const anchors=new Map([["let "+a.raw+" =",a.raw],["case ExprKind.MethodCall:","call"],[a.adjs+" = "+a.peel,"peel"],
    ["if ("+a.adjs+".length","one"],["let { kind } =","place"],["if ("+a.ck+".expr_ty","ptr"],["let "+a.mid+" =","method"],
    ...[a.place,a.peel,a.borrowFn].map(name=>["function "+name,name] as [string,string])]);
  const lines=render(a).split("\n").flatMap(line=>{
    const body=line.trimStart(),pad=line.slice(0,line.length-body.length);
    for(const [prefix,key] of anchors){
      if(!body.startsWith(prefix))continue;
      const docs=comments.get(key)??[];
      comments.delete(key);
      return [...docs.map(t=>pad+t),line];
    }
    return [line];
  });
  for(const rest of comments.values())notes.push(...rest);
  return ["import { "+names.join(", ")+" } from "+quote(index.relative(s,"imports"))+";","",...docs,
    def.replace("new Lint(","declare_lint(").replace("Level."+level,level),"",...notes,...lines,""].join("\n");
}

function contracts(a:Capture,tag:number){
  return substitute(`export interface Span {
    source_callsite():Span;
    shrink_to_lo():Span;
    shrink_to_hi():Span;
}
export interface Mutability {ref_prefix_str():string}
export interface OverloadedDeref {mutbl:Mutability;span:Span}
type Deref = {tag:DerefAdjustKind.Overloaded;overloaded:OverloadedDeref}|{tag:DerefAdjustKind.Builtin|DerefAdjustKind.Pin};
type Borrow = {tag:AutoBorrow.Ref;mutbl:{into():Mutability}}|{tag:AutoBorrow.RawPtr|AutoBorrow.Pin;mutbl:Mutability};
export interface Adjustment<T> {
    kind:{tag:Adjust.Deref;deref:Deref}|{tag:Adjust.Borrow;borrow:Borrow}
        | {tag:Adjust.NeverToAny}|{tag:Adjust.Pointer|Adjust.GenericReborrow;node:unknown};
}
export interface Expr<T> {
    hir_id:unknown;
    span:Span;
    kind:{tag:ExprKind.AddrOf;borrow:BorrowKind;inner:Expr<T>}|{tag:ExprKind.Unary;op:UnOp;inner:Expr<T>}
        | {tag:ExprKind.Index;base:Expr<T>}|{tag:ExprKind.Field;inner:Expr<T>}|{tag:ExprKind.MethodCall;receiver:Expr<T>}
        | {tag:Exclude<ExprKind,ExprKind.AddrOf|ExprKind.Unary|ExprKind.Index|ExprKind.Field|ExprKind.MethodCall>;node:unknown};
}
type Ty = {is_raw_ptr():boolean};
export type @origin = {tag:#i;autoref_span:Span;autoref_ty:Ty}|{tag:#j};
export const @origin = {
    @single:{tag:#j as const},
    @ref(v:{autoref_span:Span;autoref_ty:Ty}):@origin {return {tag:#i,autoref_span:v.autoref_span,autoref_ty:v.autoref_ty};}
};
export interface @method {def_span:Span;method_name:unknown}
export const @method = record<@method>;
export interface @suggestion {mutbl:string;deref:string;start_span:Span;end_span:Span}
export const @suggestion = record<@suggestion>;
export interface @diag {
    raw_ptr_span:Span;
    raw_ptr_ty:Ty;
    origin:@origin;
    method:@method|null;
    suggestion:@suggestion;
}
export const @diag = record<@diag>;
type DefId = Parameters<typeof find_attr<TyCtxt>>[1];
interface TyCtxt {def_span(did:DefId):Span;item_name(did:DefId):unknown}
export interface LateContext<T> {
    tcx:TyCtxt;
    typeck_results():{
        adjustments():{get(hir_id:unknown):Adjustment<T>[]|null};
        expr_ty(t:Expr<T>):Ty;
        expr_ty_adjusted(t:Expr<T>):Ty;
        type_dependent_def_id(id:unknown):DefId|null;
    };
    emit_span_lint(lint:Lint,span:Span,diag:@diag):void;
}
export interface LateLintPass {
    name():string;
    get_lints():Lint[];
    check_expr<T>(cx:LateContext<T>,expr:Expr<"_">):void;
}
`,a).replaceAll("#i",String(tag)).replaceAll("#j",String(1-tag));
}

// The verified fallback is a side-effect-free literal. Use Rust map_or
// here so AOT keeps the bool and record callbacks separate. A computed
// fallback could have effects before the map and is not accepted.
function render(a:Capture){
  return substitute(`export class @name extends declare_lint_pass("@name", [@key]) implements @trait {
    @fn<$@lt>(@cx: LateContext<$@lt>, @arg: Expr<"_">) {
        let @raw = false;
        let @inner;
        switch (@arg.kind.tag) {
            case ExprKind.AddrOf:
                if (@arg.kind.borrow !== BorrowKind.Raw) return;
                ({ inner: @inner } = @arg.kind);
                if (@inner.kind.tag !== ExprKind.Unary || @inner.kind.op !== UnOp.Deref) return;
                @raw = true;
                @inner = @inner.kind.inner;
                break;
            case ExprKind.Index: @inner = @arg.kind.base; break;
            case ExprKind.MethodCall: @inner = @arg.kind.receiver; break;
            case ExprKind.Field: @inner = @arg.kind.inner; break;
            default: return;
        }
        let @ck = @cx.typeck_results();
        let @table = @ck.adjustments();
        let @adjs = @table.get(@inner.hir_id);
        if (@adjs) {
            @adjs = @peel(@adjs);
            if (@adjs.length === 1) {
                let [@adj] = @adjs;
                let borrow = @borrowFn(@adj);
                if (borrow) {
                    let [@mut, @over] = borrow;
                    let { kind } = @place(@inner);
                    if (kind.tag !== ExprKind.Unary || kind.op !== UnOp.Deref) return;
                    let { inner: @deref } = kind;
                    if (@ck.expr_ty(@deref).is_raw_ptr()) {
                        let @mid = @arg.kind.tag === ExprKind.MethodCall
                            ? @cx.typeck_results().type_dependent_def_id(@arg.hir_id) : None;
                        if (Option(@mid).map_or(true, @did => find_attr(@cx.tcx, @did, @attr))) {
                            @cx.emit_span_lint(
                                @key,
                                @arg.span.source_callsite(),
                                @diag({
                                    raw_ptr_span: @deref.span,
                                    raw_ptr_ty: @ck.expr_ty(@deref),
                                    origin: @over ? @origin.@single : @origin.@ref({
                                        autoref_span: @inner.span,
                                        autoref_ty: @ck.expr_ty_adjusted(@inner),
                                    }),
                                    method: Option(@mid).map(@did => @method({
                                        def_span: @cx.tcx.def_span(@did),
                                        method_name: @cx.tcx.item_name(@did),
                                    })).value,
                                    suggestion: @suggestion({
                                        mutbl: @mut.ref_prefix_str(),
                                        deref: @raw ? "*" : "",
                                        start_span: @inner.span.shrink_to_lo(),
                                        end_span: @inner.span.shrink_to_hi(),
                                    }),
                                }),
                            );
                        }
                    }
                }
            }
        }
    }
}

function @place<$@lt1>(@placeArg: Expr<$@lt1>): Expr<$@lt1> {
    for (;;) {
        switch (@placeArg.kind.tag) {
            case ExprKind.Index: @placeArg = @placeArg.kind.base; break;
            case ExprKind.Field: @placeArg = @placeArg.kind.inner; break;
            default: return @placeArg;
        }
    }
}

function @peel<$@lt2>(@slice: Adjustment<$@lt2>[]): Adjustment<$@lt2>[] {
    let i = 0;
    while (@slice[i]?.kind.tag === Adjust.Deref && @slice.length - i > 1) {
        i++;
    }
    return @slice.slice(i);
}

function @borrowFn({ kind }: Adjustment<"_">): Option<[Mutability, boolean]> {
    if (kind.tag === Adjust.Deref && kind.deref.tag === DerefAdjustKind.Overloaded) {
        let { mutbl }: OverloadedDeref = kind.deref.overloaded;
        return Some([mutbl, true]);
    }
    if (kind.tag === Adjust.Borrow && kind.borrow.tag === AutoBorrow.Ref) {
        let { mutbl } = kind.borrow;
        return Some([mutbl.into(), false]);
    }
    if (matches(kind.tag, Adjust.NeverToAny, Adjust.Pointer)
        || (kind.tag === Adjust.Deref && matches(kind.deref.tag, DerefAdjustKind.Builtin, DerefAdjustKind.Pin))
        || kind.tag === Adjust.GenericReborrow
        || (kind.tag === Adjust.Borrow && matches(kind.borrow.tag, AutoBorrow.RawPtr, AutoBorrow.Pin))) return None;
    throw Error();
}`,a).replace(/\binner: inner\b/g,"inner");
}

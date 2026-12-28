import {definition,distinct} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {languageTable} from "./lint-item";
import type {Row} from "./item-syntax";
import {decl,formals} from "./receiver-types";
import {recordFields,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";
const quote=(s:string)=>JSON.stringify(s);
type Pass={name:string;keys:Row;statics:{key:string;docs:Row;def:string}[];notes:Row};

// Query an adjusted receiver chain without re-evaluating any of the
// original typeck projections or looking beyond a failed take_while guard.
function verify(s:RecordScope,a:Capture){
  const cx=definition(s,"LateContext","struct","rustc_lint::context");
  definition(s,"LintContext","trait",cx.id);
  const hir=definition(s,"hir::Expr","struct","rustc_hir::hir");
  for(const k of ["Node","ExprKind","MatchSource"])definition(s,"hir::"+k,"enum",hir.id);
  for(const text of ["pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,",
    "MethodCall(&'hir PathSegment<'hir>,&'hir Expr<'hir>,&'hir [Expr<'hir>],Span),",
    "Expr(&'hir Expr<'hir>),","Match(&'hir Expr<'hir>,&'hir [Arm<'hir>],MatchSource),",
    "Call(&'hir Expr<'hir>,&'hir [Expr<'hir>]),","Path(QPath<'hir>),","ForLoopDesugar,"])signature(hir,text);
  const lang=s.find(["LangItem"])?.expandedDeclaration;
  need(lang?.row.includes(a.lang),"language item");
  for(const text of ["pub tcx:TyCtxt<'tcx>,","impl<'tcx> LintContext for LateContext<'tcx>{",
    "pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>",
    "fn emit_span_lint<S:Into<MultiSpan>>(&self,lint:&'static Lint,span:S,decorator:impl for<'a> Diagnostic<'a>,)"])signature(cx,text);
  const tcx=cx.find(["TyCtxt"])?.owner,root=tcx?.parent?.()?.parent?.(),results=cx.find(["ty","TypeckResults"])?.owner;
  need(root?.child("middle")?.child("lang_items")?.find(["LangItem"])?.owner===s.find(["LangItem"])?.owner,"language enum");
  signature(root?.child("middle")?.child("lang_items"),"pub fn is_lang_item(self,def_id:DefId,lang_item:LangItem)->bool");
  signature(root?.child("hir"),"pub fn qpath_is_lang_item(self,qpath:QPath<'_>,lang_item:LangItem)->bool");
  signature(root?.child("hir")?.child("map"),"pub fn hir_parent_iter(self,current_id:HirId)->impl Iterator<Item=(HirId,Node<'tcx>)>");
  for(const text of ["pub fn type_dependent_def_id(&self,id:HirId)->Option<DefId>","pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>",
    "pub fn expr_adjustments(&self,expr:&hir::Expr<'_>)->&[ty::adjustment::Adjustment<'tcx>]"])signature(results,text);
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"ty::Ty","struct",ty.id);
  signature(ty.child("adjustment"),"pub target:Ty<'tcx>,");
  signature(ty,"pub struct Ty<'tcx>(Interned<'tcx,WithCachedTypeInfo<TyKind<'tcx>>>);");
  const b=s.find(["Ty"])!,r=s.variant(["ty","Ref"]);
  need(decl(b).attrs.some(v=>v[0]==="derive"&&v.includes("Copy"))&&r?.name==="TyKind"&&r.variant==="Ref","shared type");
  signature(r.owner,"Ref(Region<I>,I::Ty,Mutability),");
  for(const text of ["pub fn kind(self)->TyKind<'tcx>","pub fn is_array(self)->bool","pub fn boxed_ty(self)->Option<Ty<'tcx>>",
    "pub fn is_slice(self)->bool"])signature(ty.child("sty"),text);
  const span=hir.find(["Span"])?.owner.find(["crate","BytePos"])?.owner;
  for(const text of ["pub fn shrink_to_lo(self)->Span","pub fn shrink_to_hi(self)->Span","pub fn to(self,end:Span)->Span",
    "pub fn find_ancestor_in_same_ctxt(mut self,other:Span)->Option<Span>"])signature(span,text);
  need(["Some","Option","None","Vec"].every(n=>s.prelude(n))&&s.primitive("bool"),"prelude");
  return {hir,types:r.owner};
}

function diagnostics(s:RecordScope,a:Capture){
  const d=s.find([a.diag]),sub=s.find([a.sub]);
  need(d?.kind==="struct"&&d.name===a.diag&&sub?.kind==="enum"&&sub.name===a.sub&&d.owner===sub.owner&&
    decl(d).attrs.some(r=>r.join("")==="derive(Diagnostic)")&&decl(sub).attrs.some(r=>r.join("")==="derive(Subdiagnostic)"),"diagnostic pair");
  const fields=recordFields(decl(d).row.slice(formals(d).end+1,-1),r=>["suggestion","subdiagnostic"].includes(r[0]));
  need(fields.size===4&&[...fields.values()].every(f=>s.accessible(d.owner,f.vis)),"diagnostic fields");
  for(const [key,type] of Object.entries({target:"&'static str",edition:"&'static str",suggestion:"Span",sub:"Option<@sub>"})){
    requireShape(fields.get(key)?.type??[],type,a);
  }
  const vars=variants(decl(sub).row.slice(formals(sub).end+1,-1),r=>["primary_span","suggestion_part","multipart_suggestion","suggestion"].includes(r[0]));
  const one=vars.get(a.remove)?.fields,both=vars.get(a.explicit)?.fields;
  need(vars.size===2&&one?.size===1&&both?.size===2&&one.get("span")?.type.join("")==="Span"&&
    ["start_span","end_span"].every(k=>both.get(k)?.type.join("")==="Span"),"suggestion spans");
  return [...vars.keys()].indexOf(a.remove);
}

export function iteratorLint(index:RecordIndex,compat:string,provider:()=>string,pass:Pass,uses:Use[],row:Row,check:(fn:string)=>void){
  const s=index.scope,a:Capture={name:pass.name},text:Row=[];
  const anchors=new Map<string,Row>();
  const tokens=row.filter((t,i)=>{
    if(!t.startsWith("//"))return true;
    let j=i+1;
    while(row[j]?.startsWith("//"))j++;
    if(row[j]==="let"){
      const id=row[j+1]==="Some"?row[j+3]:row[j+1];
      anchors.set(id,[...anchors.get(id)??[],t]);
    }else pass.notes.push(t);
    return false;
  }).map(t=>{
    const str=stringToken(t);
    if(str===undefined)return t;
    text.push(quote(str));
    return '"$'+(text.length-1)+'"';
  });
  requireShape(tokens,`impl<'@lt>LateLintPass<'@lt>for @name{
    fn @fn(&mut self,@cx:&LateContext<'@lt>,@arg:&'@lt hir::Expr<'@lt>){
      let hir::ExprKind::MethodCall(@call,@recv,..)=&@arg.kind else{return;};
      let Some(@did)=@cx.typeck_results().type_dependent_def_id(@arg.hir_id)else{return;};
      if !@cx.tcx.is_lang_item(@did,LangItem::@lang){return;}
      let @rt=@cx.typeck_results().expr_ty(@recv);
      let @adjs=@cx.typeck_results().expr_adjustments(@recv);
      let @seq:Vec<_>=[@rt].into_iter().chain(@adjs.iter().map(|@adj|@adj.target)).collect();
      fn @isArray(@ta:Ty<'_>)->bool{
        if let ty::Ref(_,@pa,_)=@ta.kind(){@pa.is_array()}else{false}
      }
      fn @isBox(@tb:Ty<'_>)->bool{
        if let ty::Ref(_,@pb,_)=@tb.kind(){@pb.boxed_ty().is_some_and(Ty::is_slice)}else{false}
      }
      let (@lint,target,edition,@ufcs)=
        if @isArray(*@seq.last().unwrap())&&let Some(@idx)=@seq.iter().copied().take_while(|@it|!@isArray(*@it)).position(|@it|@it.is_array()){
          (@one,"$0","$1",@idx==0)
        }else if @isBox(*@seq.last().unwrap())&&let Some(@idx)=@seq.iter().copied().take_while(|@it|!@isBox(*@it)).position(|@it|@it.boxed_ty().is_some_and(Ty::is_slice)){
          (@two,"$2","$3",@idx==0)
        }else{return;};
      let @span=@recv.span.find_ancestor_in_same_ctxt(@arg.span);
      let sub=if let Some((_,hir::Node::Expr(@parent)))=@cx.tcx.hir_parent_iter(@arg.hir_id).nth(1)
        &&let hir::ExprKind::Match(@match,[_],hir::MatchSource::ForLoopDesugar)=&@parent.kind
        &&let hir::ExprKind::Call(@path,[_])=&@match.kind
        &&let hir::ExprKind::Path(@q)=@path.kind
        &&@cx.tcx.qpath_is_lang_item(@q,LangItem::@lang)
        &&let Some(@span)=@span{
          Some(@sub::@remove{span:@span.shrink_to_hi().to(@arg.span.shrink_to_hi()),})
        }else if @ufcs&&let Some(@span)=@span{
          Some(@sub::@explicit{start_span:@arg.span.shrink_to_lo(),end_span:@span.shrink_to_hi().to(@arg.span.shrink_to_hi()),})
        }else{None};
      @cx.emit_span_lint(@lint,@call.ident.span,@diag{target,edition,suggestion:@call.ident.span,sub},);
    }
  }`,a);
  check(a.fn);
  const names=["LangItem","hir","declare_lint","impl_lint_pass","ty","Ty",a.diag,a.sub,"LateContext","LateLintPass"];
  const allowed=new Set([...names,"LintContext"]);
  need(uses.every(u=>allowed.delete(u.local))&&!allowed.size&&pass.keys.length===2&&pass.keys.includes(a.one)&&
    pass.keys.includes(a.two)&&a.fn==="check_expr","adjusted method imports");
  names.splice(2,1,"Lint","Level","$freeze");names.push("edition_semantics_change","Edition","Vec","Some","None");
  const {hir,types}=verify(s,a),tag=diagnostics(s,a);
  const spec=provider(),lang=languageTable(index,"LangItem","LangItem");
  distinct([...names.filter(n=>n!=="$freeze"),...pass.keys,a.name,a.cx,a.arg,a.call,a.recv,a.did,a.rt,a.adjs,a.seq,
    a.isArray,a.isBox,a.lint,"target","edition",a.ufcs,a.idx,a.span,"sub","parent",a.parent,a.match,a.path,a.q]);
  a.ta=a.ta==="ty"?"ty_":a.ta;a.tb=a.tb==="ty"?"ty_":a.tb;
  distinct([a.ta,"ty","kind"]);distinct([a.tb,"ty","kind"]);
  distinct([a.it,a.isArray,a.isBox]);
  index.provide(s,"imports",[
    'import { LangItem } from '+quote(lang)+';',
    'import { Lint } from '+quote(spec)+';',
    'import { record } from '+quote(compat)+';',
    'export { LangItem, Lint };',
    'export { Level, Edition, edition_semantics_change } from '+quote(spec)+';',
    'export { declare_lint_pass as impl_lint_pass, Vec, Some, None, $freeze } from '+quote(compat)+';',
    variantTags(hir,"ExprKind","ExprTag"),variantTags(hir,"Node","NodeTag"),variantTags(hir,"MatchSource","SourceTag"),
    variantTags(types,"TyKind","ty"),contracts(a,tag)
  ].join("\n"));
  const statics=pass.statics.flatMap(x=>[...x.docs,x.def,""]);
  const code=render(a,pass.keys,text).split("\n").flatMap(line=>{
    const binding=/^(\s*)let (\w+)/.exec(line);
    if(!binding)return [line];
    const comments=anchors.get(binding[2])??[];
    anchors.delete(binding[2]);
    return [...comments.map(line=>binding[1]+line),line];
  });
  for(const rows of anchors.values())pass.notes.push(...rows);
  return ["import { "+names.join(", ")+" } from "+quote(index.relative(s,"imports"))+";","",...statics,...pass.notes,
    ...code,""].join("\n");
}

function contracts(a:Capture,tag:number){
  return substitute(`export interface Span {
    find_ancestor_in_same_ctxt(other:Span):Span|null;
    shrink_to_lo():Span;
    shrink_to_hi():Span;
    to(end:Span):Span;
}
export interface Ty<T> {
    kind():{tag:ty.Ref;pointee_ty:Ty<T>}|{tag:Exclude<ty,ty.Ref>;node:unknown};
    is_array():boolean;
    boxed_ty():Ty<T>|null;
    is_slice():boolean;
}
export namespace hir {
    export const ExprKind = ExprTag;
    export const Node = NodeTag;
    export const MatchSource = SourceTag;
    export interface Expr<T> {
        hir_id:unknown;
        span:Span;
        kind:{tag:ExprTag.MethodCall;call:{ident:{span:Span}};receiver:Expr<T>}
            | {tag:ExprTag.Match;arg:Expr<T>;arms:readonly unknown[];source:SourceTag}
            | {tag:ExprTag.Call;path:Expr<T>;args:readonly Expr<T>[]}
            | {tag:ExprTag.Path;qpath:unknown}
            | {tag:Exclude<ExprTag,ExprTag.MethodCall|ExprTag.Match|ExprTag.Call|ExprTag.Path>;node:unknown};
    }
    export type Node<T> = {tag:NodeTag.Expr;expr:Expr<T>}|{tag:Exclude<NodeTag,NodeTag.Expr>;node:unknown};
}
export type @sub = {tag:#i;span:Span}|{tag:#j;start_span:Span;end_span:Span};
export const @sub = {
    @remove(v:{span:Span}):@sub {return {tag:#i,span:v.span};},
    @explicit(v:{start_span:Span;end_span:Span}):@sub {return {tag:#j,start_span:v.start_span,end_span:v.end_span};}
};
export interface @diag {target:string;edition:string;suggestion:Span;sub:@sub|null}
export const @diag = record<@diag>;
export interface LateContext<T> {
    tcx:{
        is_lang_item(id:{},lang:LangItem):boolean;
        hir_parent_iter(id:unknown):{nth(n:number):readonly [unknown,hir.Node<T>]|null};
        qpath_is_lang_item(qpath:unknown,lang:LangItem):boolean;
    };
    typeck_results():{
        type_dependent_def_id(id:unknown):{}|null;
        expr_ty(receiver:hir.Expr<T>):Ty<T>;
        expr_adjustments(receiver:hir.Expr<T>):readonly {target:Ty<T>}[];
    };
    emit_span_lint(lint:Lint,span:Span,diag:@diag):void;
}
export interface LateLintPass {
    name():string;
    get_lints():Lint[];
    check_expr<T>(cx:LateContext<T>,expr:hir.Expr<T>):void;
}
`,a).replaceAll("#i",String(tag)).replaceAll("#j",String(1-tag));
}

function render(a:Capture,keys:Row,text:Row){
  return substitute(`export class @name extends impl_lint_pass<Lint> implements LateLintPass {
    constructor() { super("@name", [${keys.join(", ")}]); }

    @fn<$@lt>(@cx: LateContext<$@lt>, @arg: hir.Expr<$@lt>) {
        if (@arg.kind.tag !== hir.ExprKind.MethodCall) return;
        let { call: @call, receiver: @recv } = @arg.kind;
        let @did = @cx.typeck_results().type_dependent_def_id(@arg.hir_id);
        if (@did === None) return;
        if (!@cx.tcx.is_lang_item(@did, LangItem.@lang)) return;

        let @rt = @cx.typeck_results().expr_ty(@recv);
        let @adjs = @cx.typeck_results().expr_adjustments(@recv);
        let @seq = Vec.as_slice([@rt, ...@adjs.map(@adj => @adj.target)]);

        function @isArray(@ta: Ty<"_">): boolean {
            let kind = @ta.kind();
            return kind.tag === ty.Ref && kind.pointee_ty.is_array();
        }
        function @isBox(@tb: Ty<"_">): boolean {
            let kind = @tb.kind();
            return kind.tag === ty.Ref && kind.pointee_ty.boxed_ty()?.is_slice() === true;
        }

        let @lint, target, edition, @ufcs, @idx;
        if (@isArray(@seq.last().unwrap())
            && (@idx = @seq.iter().copied()
                .take_while(@it => !@isArray(@it))
                .position(@it => @it.is_array())) !== None) {
            @lint = @one;
            target = #0;
            edition = #1;
            @ufcs = @idx === 0;
        } else if (@isBox(@seq.last().unwrap())
            && (@idx = @seq.iter().copied()
                .take_while(@it => !@isBox(@it))
                .position(@it => @it.boxed_ty()?.is_slice() === true)) !== None) {
            @lint = @two;
            target = #2;
            edition = #3;
            @ufcs = @idx === 0;
        } else return;

        let @span = @recv.span.find_ancestor_in_same_ctxt(@arg.span);
        let sub;
        let parent = @cx.tcx.hir_parent_iter(@arg.hir_id).nth(1);
        let @parent = parent && parent[1].tag === hir.Node.Expr ? parent[1].expr : None;
        let @match = @parent?.kind.tag === hir.ExprKind.Match && @parent.kind.arms.length === 1
            && @parent.kind.source === hir.MatchSource.ForLoopDesugar ? @parent.kind.arg : None;
        let @path = @match?.kind.tag === hir.ExprKind.Call && @match.kind.args.length === 1 ? @match.kind.path : None;
        if (@path?.kind.tag === hir.ExprKind.Path
            && @cx.tcx.qpath_is_lang_item(@path.kind.qpath, LangItem.@lang) && @span) {
            sub = Some(@sub.@remove({
                span: @span.shrink_to_hi().to(@arg.span.shrink_to_hi()),
            }));
        } else if (@ufcs && @span) {
            sub = Some(@sub.@explicit({
                start_span: @arg.span.shrink_to_lo(),
                end_span: @span.shrink_to_hi().to(@arg.span.shrink_to_hi()),
            }));
        } else {
            sub = None;
        }
        @cx.emit_span_lint(
            @lint,
            @call.ident.span,
            @diag({ target, edition, suggestion: @call.ident.span, sub }),
        );
    }
}`,a).replace(/\b(call|receiver): \1\b/g,"$1").replace(/#([0-3])/g,(_,k)=>text[+k]);
}

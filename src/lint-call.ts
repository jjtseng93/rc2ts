// Borrowed HIR call expressions. Resolve both syntactic method calls and
// explicit functions receiving a reference, in source evaluation order.
import {definition,distinct} from "./expansion-bridge";
import {attributeTag} from "./lint-find";
import {passBindings,type Handler} from "./lint-block";
import {signature,variantTags} from "./lint-handler";
import {parts} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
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
  const diag=s.find([a.diag]),sub=s.find([a.sub]);
  need(diag?.name===a.diag&&sub?.name===a.sub&&diag?.kind==="struct"&&sub?.kind==="enum"&&
    diag.owner===sub.owner&&decl(diag).attrs.some(r=>r.join("")==="derive(Diagnostic)")&&
    decl(sub).attrs.some(r=>r.join("")==="derive(Subdiagnostic)"),"diagnostic pair");
  const fields=recordFields(decl(diag).row.slice(formals(diag).end+1,-1),r=>["label","subdiagnostic"].includes(r[0]));
  need(fields.size===5&&[...fields.values()].every(f=>s.accessible(diag.owner,f.vis)),"diagnostic visibility");
  for(const [name,type] of Object.entries({method_name:"Ident",const_name:"Ident",const_ty:"Ty<'@tcx>",receiver_span:"Span",sugg_static:"Option<@sub>"})){
    requireShape(fields.get(name)?.type??[],type,a);
  }
  const v=variants(decl(sub).row.slice(formals(sub).end+1,-1),r=>["primary_span","help","suggestion"].includes(r[0]));
  const full=v.get(a.full)?.fields,short=v.get(a.short)?.fields;
  need(v.size===2&&full?.size===3&&short?.size===1&&full.get("const_")?.type.join("")==="Span"&&
    full.get("before")?.type.join("")==="&'staticstr"&&[full,short].every(t=>t.get("const_name")?.type.join("")==="Ident"),"suggestion payload");
  a.i=String([...v.keys()].indexOf(a.full));a.j=String(1-Number(a.i));
}

function verify(s:RecordScope,hir:RecordScope,cx:RecordScope,a:Capture){
  for(const k of ["ExprKind","ItemKind","Node"])definition(s,k,"enum",hir.id);
  for(const text of ["pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,",
    "MethodCall(&'hir PathSegment<'hir>,&'hir Expr<'hir>,&'hir [Expr<'hir>],Span),",
    "Call(&'hir Expr<'hir>,&'hir [Expr<'hir>]),","Path(QPath<'hir>),","AddrOf(BorrowKind,Mutability,&'hir Expr<'hir>),",
    "Item(&'hir Item<'hir>),","Const(Ident,&'hir Generics<'hir>,&'hir Ty<'hir>,ConstItemRhs<'hir>),","pub vis_span:Span,"])signature(hir,text);
  const res=definition(s,"Res","enum","rustc_hir::def");
  definition(s,"DefKind","enum",res.id);
  signature(res,"Def(DefKind,DefId),");
  signature(res,"pub fn opt_def_id(&self)->Option<DefId>");
  const kinds=res.source().items.get("DefKind")!.row;
  const members=parts(kinds.slice(kinds.indexOf("{")+1,-1),true);
  for(const k of [a.firstKind,a.lastKind]){
    need(s.variant(["DefKind",k])?.name==="DefKind"&&members.some(v=>v.length===1&&v[0]===k),"unit definition kind");
  }
  const adj=definition(s,"Adjust","enum","rustc_middle::ty::adjustment");
  signature(adj,"pub kind:Adjust,");signature(adj,"Deref(DerefAdjustKind),");
  const span=hir.find(["Span"])?.owner.find(["crate","BytePos"])?.owner,tcx=cx.find(["TyCtxt"])?.owner,results=cx.find(["ty","TypeckResults"])?.owner;
  for(const text of ["pub fn find_ancestor_inside(mut self,outer:Span)->Option<Span>","pub fn can_be_used_for_suggestions(self)->bool",
    "pub fn is_empty(self)->bool","pub fn between(self,end:Span)->Span"])signature(span,text);
  signature(cx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
  signature(cx,"pub fn qpath_res(&self,qpath:&hir::QPath<'_>,id:hir::HirId)->Res");
  for(const text of ["pub fn qpath_res(&self,qpath:&hir::QPath<'_>,id:HirId)->Res",
    "pub fn type_dependent_def_id(&self,id:HirId)->Option<DefId>","pub fn node_type_opt(&self,id:HirId)->Option<Ty<'tcx>>",
    "pub fn expr_adjustments(&self,expr:&hir::Expr<'_>)->&[ty::adjustment::Adjustment<'tcx>]"])signature(results,text);
  signature(tcx?.parent?.(),"impl<'tcx> rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for DefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]");
  signature(tcx?.parent?.(),"pub fn opt_item_ident(self,def_id:impl IntoQueryKey<DefId>)->Option<Ident>");
  signature(tcx?.parent?.()?.parent?.()?.child("hir")?.child("map"),"pub fn hir_get_if_local(self,id:DefId)->Option<Node<'tcx>>");
  diagnostics(s,a);
  need(["Some","None","matches"].every(n=>s.prelude(n))&&!s.macro(["matches"]),"prelude");
  const tag=attributeTag(s,"find_attr",rustTokens(a.cx+".tcx,"+a.did+","+a.attr),a.cx,a.did,a.attr);
  return {res,adj,tag};
}

function contracts(index:RecordIndex,compat:string,hir:RecordScope,owner:RecordScope,cx:RecordScope,provider:()=>string,a:Capture){
  const s=index.scope,{res,adj,tag}=verify(s,hir,cx,a);
  const spec=provider(),base=passBindings(index,owner,spec,compat);
  index.provide(s,"imports",[
    'import { find_attr, record } from '+quote(compat)+';',
    'import { Level, type Lint } from '+quote(spec)+';',
    'export { find_attr };',
    'export { Vec, matches } from '+quote(compat)+';',
    'export { declare_lint, declare_lint_pass } from '+quote(base)+';',
    'export const '+a.level+' = Level.'+a.level+';',
    'export const '+a.attr+' = '+tag+';',
    variantTags(hir,"ExprKind"),variantTags(hir,"ItemKind"),variantTags(hir,"Node","NodeTag"),
    variantTags(res,"Res","ResTag"),variantTags(res,"DefKind"),variantTags(adj,"Adjust"),
    substitute(`export interface Span {
    find_ancestor_inside(outer:Span):Span|null;
    can_be_used_for_suggestions():boolean;
    between(end:Span):Span;
    is_empty():boolean;
}
type Ident = {span:Span};
type DefId = Parameters<typeof find_attr<TyCtxt>>[1];
export interface Expr<T> {
    hir_id:unknown;
    span:Span;
    kind:{tag:ExprKind.Call;path:Expr<T>;args:Expr<T>[]}
        | {tag:ExprKind.MethodCall|ExprKind.AddrOf;receiver:Expr<T>}
        | {tag:ExprKind.Path;qpath:unknown}
        | {tag:Exclude<ExprKind,ExprKind.Call|ExprKind.MethodCall|ExprKind.AddrOf|ExprKind.Path>;node:unknown};
}
type Item = {span:Span;vis_span:Span;kind:{tag:ItemKind.Const;ident:Ident}|{tag:Exclude<ItemKind,ItemKind.Const>;node:unknown}};
type Node = {tag:NodeTag.Item;item:Item}|{tag:Exclude<NodeTag,NodeTag.Item>;node:unknown};
export const Node = { Item(value:Node|null){return value?.tag===NodeTag.Item?value.item:null;} };
type Resolution = {tag:ResTag.Def;kind:DefKind;id:DefId}|{tag:Exclude<ResTag,ResTag.Def>;node:unknown};
export const Res = { Def(value:Resolution){return value.tag===ResTag.Def?value:null;} };
interface TyCtxt {
    hir_get_if_local(id:DefId):Node|null;
    opt_item_ident(id:DefId):Ident|null;
}
export type @sub = {tag:#i;const_:Span;before:string;const_name:Ident}|{tag:#j;const_name:Ident};
export const @sub = {
    @full(v:{const_:Span;before:string;const_name:Ident}):@sub {return {tag:#i,const_:v.const_,before:v.before,const_name:v.const_name};},
    @short(v:{const_name:Ident}):@sub {return {tag:#j,const_name:v.const_name};}
};
export interface @diag {
    method_name:Ident;
    const_name:Ident;
    const_ty:{};
    receiver_span:Span;
    sugg_static:@sub|null;
}
export const @diag = record<@diag>;
export interface LateContext<T> {
    tcx:TyCtxt;
    qpath_res(qpath:unknown,id:unknown):{opt_def_id():DefId|null};
    typeck_results():{
        type_dependent_def_id(id:unknown):DefId|null;
        qpath_res(qpath:unknown,id:unknown):Resolution;
        expr_adjustments(receiver:Expr<T>):{kind:{tag:Adjust}}[];
        node_type_opt(id:unknown):{}|null;
    };
    emit_span_lint(lint:Lint,span:Span,diag:@diag):void;
}
export interface LateLintPass {
    name():string;
    get_lints():Lint[];
    check_expr<T>(cx:LateContext<T>,expr:Expr<T>):void;
}
`,a).replaceAll("#i",a.i).replaceAll("#j",a.j)
  ].join("\n"));
  return index.relative(s,"imports");
}

function call(c:MethodSyntax,a:Capture){
  c.need("let");
  a.ck=c.take();
  c.need("=",a.cx,".","typeck_results","(",")",";","let");
  requireShape(c.group("("),"@did,@receiver",a);
  c.need("=","match",a.arg,".","kind");
  const arms=c.group("{");
  c.need(";");
  requireShape(arms,`ExprKind::MethodCall(_,@receiver,_,_)=>{(@ck.type_dependent_def_id(@arg.hir_id),@receiver)}
    ExprKind::Call(@path,[@receiver,..])=>match @receiver.kind{
      ExprKind::AddrOf(_,_ ,@receiver)=>match @path.kind{
        ExprKind::Path(ref @q)=>{(@cx.qpath_res(@q,@path.hir_id).opt_def_id(),@receiver)}
        _=>return,
      },
      _=>return,
    },
    _=>return,`,a);
  c.need("let","Some","(",a.did,")","=",a.did,"else","{","return",";","}",";");
}

export function callLint(index:RecordIndex,compat:string,hir:RecordScope,owner:RecordScope,context:RecordScope,
  provider:()=>string,{key,name,fn,trait,params,docs,notes,def,body}:Handler,uses:Use[]){
  const a:Capture={...params,name,key,fn,trait};
  need(params.context==="LateContext"&&params.expr==="Expr"&&fn==="check_expr","call context");
  const anchors=new Map<string,string[]>();
  const c=new MethodSyntax(body.filter((t,i)=>{
    if(!t.startsWith("//"))return true;
    let j=i+1;
    while(body[j]?.startsWith("//"))j++;
    const anchor=body[j]==="ExprKind"?"case ExprKind."+body[j+2]+":":
      body[j]==="&&"?(body[j+1]==="!"?"if (!Vec.":body[j+1]==="find_attr"?"&& find_attr(":""):
      body[j]==="let"&&body[j+1]==="sugg_static"?"let sugg_static;":"";
    if(anchor)anchors.set(anchor,[...anchors.get(anchor)??[],t]);
    else notes.push(t);
    return false;
  }));
  call(c,a);
  requireShape(c.rest(),`if let ExprKind::Path(@q)=&@receiver.kind
    &&let Res::Def(DefKind::@firstKind|DefKind::@lastKind,@id)=@ck.qpath_res(@q,@receiver.hir_id)
    &&!@cx.typeck_results().expr_adjustments(@receiver).into_iter().any(|@adj|matches!(@adj.kind,Adjust::Deref(_)))
    &&find_attr!(@cx.tcx,@did,@attr)
    &&let Some(method_name)=@cx.tcx.opt_item_ident(@did)
    &&let Some(const_name)=@cx.tcx.opt_item_ident(@id)
    &&let Some(const_ty)=@ck.node_type_opt(@receiver.hir_id){
      let sugg_static=if let Some(Node::Item(@item))=@cx.tcx.hir_get_if_local(@id)
        &&let ItemKind::Const(@ident,@g,@ty,@rhs)=@item.kind{
          if let Some(@vis)=@item.vis_span.find_ancestor_inside(@item.span)
            &&@item.span.can_be_used_for_suggestions()&&@vis.can_be_used_for_suggestions(){
            Some(@sub::@full{const_:@item.vis_span.between(@ident.span),before:if !@vis.is_empty(){" "}else{""},const_name,})
          }else{Some(@sub::@short{const_name})}
        }else{None};
      @cx.emit_span_lint(@key,@arg.span,@diag{method_name,const_name,const_ty,receiver_span:@receiver.span,sugg_static,},);
    }`,a);
  const level=/new Lint\("[^"]+", Level\.(\w+),/.exec(def)?.[1];
  need(level,"lint level");a.level=level;
  const names=["find_attr","DefKind","Res","Expr","ExprKind","ItemKind","Node","declare_lint","declare_lint_pass","Adjust",a.diag,a.sub,"LateContext",trait];
  const allowed=new Set([...names,"LintContext"]);
  need(uses.every(u=>allowed.delete(u.local))&&!allowed.size,"expression imports");
  names.push(level,"matches","Vec",a.attr);
  distinct([...names,name,key,a.cx,a.arg,a.ck,a.did,a.receiver,a.path,a.q,a.id,a.adj,a.item,a.ident,a.vis,a.g,a.ty,a.rhs,
    "first","arg","def","method_name","const_name","const_ty","sugg_static"]);
  const api=contracts(index,compat,hir,owner,context,provider,a);
  const code=render(a).split("\n").flatMap(line=>{
    for(const [prefix,rows] of anchors){
      if(!line.trimStart().startsWith(prefix))continue;
      anchors.delete(prefix);
      const indent=line.slice(0,line.length-line.trimStart().length);
      return [...rows.map(row=>indent+row),line];
    }
    return [line];
  });
  for(const rows of anchors.values())notes.push(...rows);
  return ['import { '+names.join(", ")+' } from '+quote(api)+';',"",...docs,
    def.replace("new Lint(","declare_lint(").replace("Level."+level,level),"",...notes,...code,""].join("\n");
}
function render(a:Capture){
  return substitute(`export class @name extends declare_lint_pass("@name", [@key]) implements @trait {
    @fn<$@lt>(@cx: LateContext<$@lt>, @arg: Expr<$@lt>) {
        let @ck = @cx.typeck_results();
        let @did, @receiver;
        switch (@arg.kind.tag) {
            case ExprKind.MethodCall:
                [@did, @receiver] = [@ck.type_dependent_def_id(@arg.hir_id), @arg.kind.receiver];
                break;
            case ExprKind.Call:
                let { path: @path, args: [first] } = @arg.kind;
                switch (first?.kind.tag) {
                    case ExprKind.AddrOf:
                        let { receiver: arg } = first.kind;
                        switch (@path.kind.tag) {
                            case ExprKind.Path:
                                let { qpath: @q } = @path.kind;
                                [@did, @receiver] = [@cx.qpath_res(@q, @path.hir_id).opt_def_id(), arg];
                                break;
                            default: return;
                        }
                        break;
                    default: return;
                }
                break;
            default: return;
        }
        if (@did === null) {
            return;
        }

        if (@receiver.kind.tag === ExprKind.Path) {
            let { qpath: @q } = @receiver.kind;
            let def = Res.Def(@ck.qpath_res(@q, @receiver.hir_id));
            if (def && matches(def.kind, DefKind.@firstKind, DefKind.@lastKind)) {
                let @id = def.id;
                if (!Vec.as_slice(@cx.typeck_results().expr_adjustments(@receiver))
                    .into_iter().any(@adj => matches(@adj.kind.tag, Adjust.Deref))
                    && find_attr(@cx.tcx, @did, @attr)) {
                    let method_name = @cx.tcx.opt_item_ident(@did);
                    if (method_name) {
                        let const_name = @cx.tcx.opt_item_ident(@id);
                        if (const_name) {
                            let const_ty = @ck.node_type_opt(@receiver.hir_id);
                            if (const_ty !== null) {
                                let sugg_static;
                                let @item = Node.Item(@cx.tcx.hir_get_if_local(@id));
                                if (@item && @item.kind.tag === ItemKind.Const) {
                                    let { ident: @ident } = @item.kind;
                                    let @vis = @item.vis_span.find_ancestor_inside(@item.span);
                                    if (@vis && @item.span.can_be_used_for_suggestions()
                                        && @vis.can_be_used_for_suggestions()) {
                                        sugg_static = @sub.@full({
                                            const_: @item.vis_span.between(@ident.span),
                                            before: !@vis.is_empty() ? " " : "",
                                            const_name,
                                        });
                                    } else {
                                        sugg_static = @sub.@short({ const_name });
                                    }
                                } else {
                                    sugg_static = null;
                                }
                                @cx.emit_span_lint(
                                    @key,
                                    @arg.span,
                                    @diag({ method_name, const_name, const_ty, receiver_span: @receiver.span, sugg_static }),
                                );
                            }
                        }
                    }
                }
            }
        }
    }
}`,a).replace(/\b(path|qpath|ident): \1\b/g,"$1");
}

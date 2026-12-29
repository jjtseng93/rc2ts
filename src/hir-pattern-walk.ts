// Expand the pattern and path part of intravisit on the existing body
// visitor. It retains the same nested filter and unit visitor result.
import {print,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {bodyWalk} from "./hir-body-walk";
import {walkPattern} from "./hir-expression-walk";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function patternWalk(ctx:RecordIndex,v:RecordScope,hir:RecordScope,res:RecordScope){
  const base=bodyWalk(ctx,v,hir);
  const lib=ctx.link(definition(v,"VisitorResult","trait","rustc_ast_ir::visit"));
  for(const name of ["Pat","PatField","PatExpr","Path"])definition(v,name,"struct",hir.id);
  for(const name of ["PatKind","PatExprKind","QPath"])definition(v,name,"enum",hir.id);
  signature(hir,"pub struct PatField<'hir>{#[stable_hash(ignore)] pub hir_id:HirId,pub ident:Ident,pub pat:&'hir Pat<'hir>,pub is_shorthand:bool,pub span:Span,}");
  signature(hir,"pub struct PatExpr<'hir>{#[stable_hash(ignore)] pub hir_id:HirId,pub span:Span,pub kind:PatExprKind<'hir>,}");
  signature(hir,"pub enum PatExprKind<'hir>{Lit{lit:Lit,negated:bool,},Path(QPath<'hir>),}");
  signature(hir,"pub enum QPath<'hir>{Resolved(Option<&'hir Ty<'hir>>,&'hir Path<'hir>),TypeRelative(&'hir Ty<'hir>,&'hir PathSegment<'hir>),}");
  signature(hir,"pub struct Path<'hir,R=Res>{pub span:Span,pub res:R,pub segments:&'hir[PathSegment<'hir>],}");
  signature(res,"pub enum Res<Id=HirId>{");
  signature(res,"Local(Id),");
  const def=`fn visit_pat(&mut self,p:&'v Pat<'v>)->Self::Result{walk_pat(self,p)}
    fn visit_pat_field(&mut self,f:&'v PatField<'v>)->Self::Result{walk_pat_field(self,f)}
    fn visit_pat_expr(&mut self,expr:&'v PatExpr<'v>)->Self::Result{walk_pat_expr(self,expr)}`;
  const paths=`fn visit_qpath(&mut self,qpath:&'v QPath<'v>,id:HirId,_span:Span)->Self::Result{walk_qpath(self,qpath,id)}
    fn visit_path(&mut self,path:&Path<'v>,_id:HirId)->Self::Result{walk_path(self,path)}`;
  signature(v,def);
  signature(v,paths);
  const visitor=`export abstract class Visitor<v> extends Base<v>{
    visit_pat(p:Pat<v>):SelfResult{return walk_pat(this,p)}
    visit_pat_field(f:PatField<v>):SelfResult{return walk_pat_field(this,f)}
    visit_pat_expr(expr:PatExpr<v>):SelfResult{return walk_pat_expr(this,expr)}
    visit_qpath(qpath:QPath<v>,id:HirId,_span:Span):SelfResult{return walk_qpath(this,qpath,id)}
    visit_path(path:Path<v>,_id:HirId):SelfResult{return walk_path(this,path)}
}`;
  signature(v,"pub trait Visitor<'v>:Sized{");
  const originals=[`pub trait Visitor<'v>:Sized{${def}${paths}}`],code=[visitor];
  checkSimilarity(v.id+"::Visitor patterns",originals.join(" "),visitor);
  const source=(name:string)=>{
    const item=v.source().items.get("walk_"+name);
    need(item&&!item.attrs.length,"walk_"+name);
    return item.row;
  };
  function add(name:string,body:string){
    const rs=source(name).join(" ");
    checkSimilarity(v.id+"::walk_"+name,rs,body);
    originals.push(rs);
    code.push(body);
  }
  const pattern=walkPattern(hir,source("pat"));
  add("pat",pattern.code);
  function walk(name:string,rs:string,ts:string){
    const a=read(source(name),`pub fn walk_${name}<'v,V:Visitor<'v>>(@visitor:&mut V,${rs}`);
    add(name,print(a,`export function walk_${name}<v,V extends Visitor<v>>(@visitor:V,${ts}`));
  }
  walk("pat_field",`@field:&'v PatField<'v>)->V::Result{
    let PatField{hir_id,ident,pat,is_shorthand:_,span:_}=@field;
    try_visit!(@visitor.visit_id(*hir_id));
    try_visit!(@visitor.visit_ident(*ident));
    @visitor.visit_pat(*pat)
  }`,`@field:PatField<v>):VResult{
    let {hir_id,ident,pat}=@field;
    try_visit(@visitor.visit_id(hir_id));
    try_visit(@visitor.visit_ident(ident));
    return @visitor.visit_pat(pat)
}`);
  walk("pat_expr",`@expr:&'v PatExpr<'v>)->V::Result{
    let PatExpr{hir_id,span,kind}=@expr;
    try_visit!(@visitor.visit_id(*hir_id));
    match kind{
      PatExprKind::Lit{lit,negated}=>@visitor.visit_lit(*hir_id,*lit,*negated),
      PatExprKind::Path(@qpath)=>@visitor.visit_qpath(@qpath,*hir_id,*span),
    }
  }`,`@expr:PatExpr<v>):VResult{
    let {hir_id,span,kind}=@expr;
    try_visit(@visitor.visit_id(hir_id));
    switch(kind.tag){
        case PatExprKind.Lit:return @visitor.visit_lit(hir_id,kind.lit,kind.negated);
        case PatExprKind.Path:return @visitor.visit_qpath(kind.path,hir_id,span);
    }
}`);
  walk("qpath",`@qpath:&'v QPath<'v>,@id:HirId,)->V::Result{
    match *@qpath{
      QPath::Resolved(ref @maybe,ref @path)=>{
        visit_opt!(@visitor,visit_ty_unambig,@maybe);
        @visitor.visit_path(@path,@id)
      }
      QPath::TypeRelative(ref @ty,ref @segment)=>{
        try_visit!(@visitor.visit_ty_unambig(@ty));
        @visitor.visit_path_segment(@segment)
      }
    }
  }`,`@qpath:QPath<v>,@id:HirId):VResult{
    switch(@qpath.tag){
        case QPathKind.Resolved:{
            let {maybe_qself:@maybe,path:@path}=@qpath;
            visit_opt.visit_ty_unambig(@visitor,@maybe);
            return @visitor.visit_path(@path,@id)
        }
        case QPathKind.TypeRelative:{
            let {qself:@ty,segment:@segment}=@qpath;
            try_visit(@visitor.visit_ty_unambig(@ty));
            return @visitor.visit_path_segment(@segment)
        }
    }
}`);
  walk("path",`@path:&Path<'v>)->V::Result{
    let Path{segments,span:_,res:_}=@path;
    walk_list!(@visitor,visit_path_segment,*segments);
    V::Result::output()
  }`,`@path:Path<v>):VResult{
    let {segments,span:_span,res:_res}=@path;
    walk_list.visit_path_segment(@visitor,segments);
    return Result.output()
}`);
  const imports=`import {Unit as Result} from "${lib}";
import {Visitor as Base,HirId,Ident,Span,TypeNode,Expr,Lit,PathSegment} from "${base}";`;
  checkSimilarity(v.id+"::pattern traversal",originals.join("\n"),[imports,...code].join("\n"));
  const file=ctx.provide(v,"patterns",`${imports}
export {Expr,ExprKind,walk_expr,type HirId,type Span} from "${base}";
export interface Upvar{span:Span}
export type VResult=void;
type SelfResult=VResult;
${variantTags(res,"Res")}
export type Resolution={tag:Res.Local;var_id:HirId}|{tag:Exclude<Res,Res.Local>};
export interface Path<v=unknown>{span:Span;res:Resolution;segments:readonly PathSegment[]}
${variantTags(hir,"QPath","QPathKind")}
export type QPath<v=unknown>=
    |{tag:QPathKind.Resolved;maybe_qself:TypeNode|null;path:Path<v>}
    |{tag:QPathKind.TypeRelative;qself:TypeNode;segment:PathSegment};
${variantTags(hir,"PatExprKind")}
export interface PatExpr<v=unknown>{
    hir_id:HirId;
    span:Span;
    kind:{tag:PatExprKind.Lit;lit:Lit;negated:boolean}|{tag:PatExprKind.Path;path:QPath<v>};
}
export interface PatField<v=unknown>{hir_id:HirId;ident:Ident;pat:Pat<v>}
${pattern.api}
const try_visit=Result.branch;
const walk_list={
    visit_pat<T>(v:Visitor<T>,xs:readonly Pat[]){for(const x of xs)try_visit(v.visit_pat(x))},
    visit_pat_field<T>(v:Visitor<T>,xs:readonly PatField[]){for(const x of xs)try_visit(v.visit_pat_field(x))},
    visit_path_segment<T>(v:Visitor<T>,xs:readonly PathSegment[]){for(const x of xs)try_visit(v.visit_path_segment(x))},
};
const visit_opt={
    visit_pat<T>(v:Visitor<T>,p:Pat|null){if(p!==null)try_visit(v.visit_pat(p))},
    visit_pat_expr<T>(v:Visitor<T>,p:PatExpr|null){if(p!==null)try_visit(v.visit_pat_expr(p))},
    visit_ty_unambig<T>(v:Visitor<T>,ty:TypeNode|null){if(ty!==null)try_visit(v.visit_ty_unambig(ty))},
};
${code.join("\n\n")}
`);
  return {base,file};
}

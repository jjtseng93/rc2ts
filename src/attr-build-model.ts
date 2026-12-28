import {validation} from "./attr-template";
import {includes} from "./clock-inputs";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);
// Propagate a known name through the actual wrapper. Unknown symbols or
// wrappers that change it cannot select the non-warning projection.
export function wordValidator(ctx:RecordIndex,method:string,value:string){
  const b=ctx.scope.find([method]),s=b?.owner,d=s?.source().items.get(method);
  need(b?.name===method&&b.kind==="fn"&&s&&d,"word validator");
  const a:Capture={method};
  requireShape(d.row,`pub(crate) fn @method(@cx:&ExtCtxt<'_>,@meta:&MetaItem,@name:Symbol){
    let @t=AttributeTemplate{word:true,..Default::default()};
    validate_attr::@check(&@cx.sess.psess,@meta,AttrStyle::Outer,@name,@t,true,);
  }`,a);
  const v=s.find(["validate_attr",a.check]);
  need(v?.kind==="fn"&&v.name===a.check&&s.prelude("Default"),"word template");
  const cx=definition(s,"ExtCtxt","struct","rustc_expand::base");
  definition(s,"MetaItem","struct","rustc_ast::ast");
  definition(s,"AttrStyle","enum","rustc_ast::ast");
  definition(s,"Symbol","struct","rustc_span::symbol");
  need(s.find(["AttributeTemplate"])?.owner===v.owner.find(["AttributeTemplate"])?.owner&&
    cx.find(["Session"])?.owner.find(["ParseSess"])?.owner===v.owner.find(["ParseSess"])?.owner,"template owner");
  const {inputs,spec}=validation(ctx,v.owner,a.check,value);
  const api=ctx.provide(s,"word",[
    'import type { ParseSess } from '+quote(inputs)+';',
    'export { type MetaItem, type AttributeTemplate } from '+quote(inputs)+';',
    'export { AttrStyle } from "@rc2ts/expand";',
    'export { type Symbol } from "@rc2ts/compat";',
    'export * as validate_attr from '+quote(spec)+';',
    'export interface ExtCtxt { sess: { psess: ParseSess } }',""
  ].join("\n"));
  const source=[`use rustc_ast::{AttrStyle,MetaItem};
    use rustc_attr_parsing::{AttributeTemplate,validate_attr};
    use rustc_expand::base::ExtCtxt;
    use rustc_span::Symbol;`,...d.row].join(" ");
  const ts=['import { AttrStyle, MetaItem, AttributeTemplate, validate_attr, ExtCtxt, Symbol } from '+quote(api)+';',
    substitute(`export function @method(@cx: ExtCtxt, @meta: MetaItem, @name: Symbol) {
    let @t: AttributeTemplate = { word: true, list: null, one_of: [], name_value_str: null, docs: null };
    validate_attr.@check(@cx.sess.psess, @meta, AttrStyle.Outer, @name, @t, true,);
}`,a),""].join("\n");
  checkSimilarity(s.id+"::"+method,source,ts);
  return {inputs,link:ctx.provide(s,method,ts)};
}

function defaults(ast:RecordScope){
  for(const name of ["Generics","WhereClause"]){
    const d=ast.source().items.get(name);
    need(d?.attrs.some(row=>row[0]==="derive"&&row.includes("Default")),"derived default "+name);
  }
  signature(ast,"pub struct Generics{pub params:ThinVec<GenericParam>,pub where_clause:WhereClause,pub span:Span,}");
  signature(ast,"pub struct WhereClause{pub has_where_token:bool,pub predicates:ThinVec<WherePredicate>,pub span:Span,}");
  signature(ast.find(["Span"])?.owner.parent?.(),"impl Default for Span{fn default()->Self{DUMMY_SP}}");
  signature(ast,"impl Default for FnHeader{fn default()->FnHeader{FnHeader{safety:Safety::Default,coroutine_marker:None,constness:Const::No,ext:Extern::None,}}}");
  signature(ast,"pub struct FnSig{pub header:FnHeader,pub decl:Box<FnDecl>,pub span:Span,}");
  signature(ast,"pub enum Const{Yes(Span),No,}");
  signature(ast,"pub enum Extern{None,");
}
// Verify the registry crate and the ordered-push expansion for each arity.
// Never execute arbitrary external macro bodies in the JS host.
export function thinVector(s:RecordScope,n:number){
  const m=s.macro(["thin_vec"]),reg=m?.owner.registry,owner=m?.owner;
  need(m?.name==="thin_vec"&&reg?.startsWith("thin-vec-")&&owner?.id==="thin_vec"&&n>0,"thin_vec macro");
  const args=Array.from({length:n},(_,i)=>"elem"+i),crate="$crate:"+reg;
  const expanded=s.expand(["thin_vec"],args.flatMap((k,i)=>i?[",",k]:[k]));
  const pattern="{let len=["+args.map(k=>"provider::thin_vec!(@@UNIT "+k+")").join(",")+"].len();"+
    "let mut vec=provider::ThinVec::with_capacity(len);"+args.map(k=>"vec.push("+k+");").join("")+"vec}";
  need(expanded&&!expanded.includes("provider")&&shape(expanded.map(t=>t===crate?"provider":t),pattern),"thin_vec expansion");
  const unit=s.expand(["thin_vec"],["@","UNIT","item"]);
  need(unit&&shape(unit,"()"),"thin_vec count");
  const pkg=owner.packageTokens?.()??[];
  need(includes(pkg,"pub fn with_capacity(cap:usize)->Self")&&includes(pkg,"pub fn push(&mut self,val:T)"),"thin_vec allocation");
  return owner;
}

export function buildInputs(s:RecordScope){
  const base=definition(s,"ExtCtxt","struct","rustc_expand::base"),ast=definition(s,"ast::MetaItem","struct","rustc_ast::ast");
  definition(s,"Annotatable","enum",base.id);
  definition(s,"Span","struct","rustc_span::span_encoding");
  const symbol=definition(s,"Ident","struct","rustc_span::symbol");
  signature(symbol,"pub fn from_str_and_span(string:&str,span:Span)->Ident{Ident::new(Symbol::intern(string),span)}");
  signature(symbol,"pub fn intern(str:&str)->Self");
  for(const k of ["FnSig","FnHeader","Generics","Stmt"])definition(s,k,"struct",ast.id);
  for(const k of ["ItemKind","Safety","StmtKind","ast::FnRetTy"])definition(s,k,"enum",ast.id);
  need(base.source().items.get("Annotatable")?.attrs.some(t=>t[0]==="derive"&&t.includes("Clone")),"Annotatable::clone");
  signature(base,"pub fn span(&self)->Span");
  signature(base,"pub fn with_def_site_ctxt(&self,span:Span)->Span");
  signature(base,"pub fn dcx(&self)->DiagCtxtHandle<'a>");
  signature(base,"pub sess:&'a Session,");
  signature(base.find(["Session"])?.owner,"pub psess:ParseSess,");
  signature(base,"Item(Box<ast::Item>),");
  signature(base,"Stmt(ast::Stmt),");
  signature(ast,"Item(Box<Item>),");
  signature(ast,"Fn(Box<Fn>),");
  signature(ast,"Ty(Box<Ty>),");
  signature(ast,"impl Clone for Ty{fn clone(&self)->Self");
  signature(ast,"pub struct Fn{pub defaultness:Defaultness,pub ident:Ident,pub generics:Generics,pub sig:FnSig,");
  defaults(ast);
  need(["Some","Default","Clone","Vec","vec"].every(id=>s.prelude(id))&&!s.macro(["vec"]),"builder prelude");
  thinVector(s,1);
  return {base,ast};
}

// Every accepted builder method supplies both the Rust signature to resolve
// and the TS contract to expose. Check each method where it is actually used.
const methods=[
  "ty_self_ref(&self,span:Span)->Box<ast::Ty>",
  "expr_self(&self,span:Span)->Box<ast::Expr>",
  "expr_binary(&self,sp:Span,op:ast::BinOpKind,lhs:Box<ast::Expr>,rhs:Box<ast::Expr>,)->Box<ast::Expr>",
  "expr_paren(&self,sp:Span,e:Box<ast::Expr>)->Box<ast::Expr>",
  "expr_call_global(&self,sp:Span,fn_path:Path,args:ThinVec<Box<ast::Expr>>,)->Box<ast::Expr>",
  "expr_bool(&self,span:Span,value:bool)->Box<ast::Expr>",
  "expr_some(&self,sp:Span,expr:Box<ast::Expr>)->Box<ast::Expr>",
  "pat_name(&self,span:Span,name:Symbol)->ast::Pat",
  "pat_path(&self,span:Span,path:Path)->ast::Pat",
  "pat_some(&self,span:Span,pat:ast::Pat)->ast::Pat",
  "arm(&self,span:Span,pat:ast::Pat,expr:Box<ast::Expr>)->ast::Arm",
  "expr_match(&self,span:Span,arg:Box<ast::Expr>,arms:ThinVec<ast::Arm>,)->Box<Expr>",
  "macro_call(&self,span:Span,path:Path,delim:Delimiter,tokens:TokenStream,)->Box<ast::MacCall>",
  "expr_macro_call(&self,span:Span,call:Box<ast::MacCall>)->Box<ast::Expr>",
  "stmt_expr(&self,expr:Box<ast::Expr>)->ast::Stmt",
  "pat_wild(&self,span:Span)->ast::Pat",
  "std_path(&self,span:Span,components:&[Symbol])->Path",
  "path_ident(&self,span:Span,id:Ident)->Path",
  "ty(&self,span:Span,kind:ast::TyKind)->Box<ast::Ty>",
  "ty_path(&self,path:Path)->Box<ast::Ty>",
  "ty_name(&self,span:Span,name:Symbol)->Box<ast::Ty>",
  "ty_ptr(&self,span:Span,ty:Box<ast::Ty>,mutbl:ast::Mutability)->Box<ast::Ty>",
  "ty_unit(&self,span:Span)->Box<ast::Ty>",
  "expr_path(&self,path:Path)->Box<ast::Expr>",
  "expr_name(&self,span:Span,name:Symbol)->Box<ast::Expr>",
  "expr_ref(&self,sp:Span,e:Box<ast::Expr>)->Box<ast::Expr>",
  "expr_call(&self,span:Span,expr:Box<ast::Expr>,args:ThinVec<Box<ast::Expr>>,)->Box<ast::Expr>",
  "expr_call_ident(&self,span:Span,id:Ident,args:ThinVec<Box<ast::Expr>>,)->Box<ast::Expr>",
  "param(&self,span:Span,name:Symbol,ty:Box<ast::Ty>)->ast::Param",
  "fn_decl(&self,inputs:ThinVec<ast::Param>,output:ast::FnRetTy)->Box<ast::FnDecl>",
  "block_expr(&self,expr:Box<ast::Expr>)->Box<ast::Block>",
  "block(&self,span:Span,stmts:ThinVec<ast::Stmt>)->Box<ast::Block>",
  "item_fn(&self,sig:ast::FnSig,ident:Ident,generics:ast::Generics,body:Option<Box<ast::Block>>,)->Box<ast::Fn>",
  "attr_word(&self,name:Symbol,span:Span)->ast::Attribute",
  "item(&self,span:Span,attrs:ast::AttrVec,kind:ast::ItemKind)->Box<ast::Item>",
  "item_const_underscore(&self,span:Span,body:Box<ast::Block>)->Box<ast::Item>",
  "stmt_item(&self,sp:Span,item:Box<ast::Item>)->ast::Stmt"
];
function type(t:string){
  return t.replaceAll("ast::","").replace(/Box<(\w+)>/g,"$1").replace(/ThinVec<(\w+)>/g,"$1[]")
    .replace("AttrVec","Attribute[]").replace("&[Symbol]","Symbol[]").replace("Option<Block>","Block | null");
}
export class BuildMethods{
  private used=new Map<string,{types:Row;result:string;decl:string}>();
  constructor(readonly base:RecordScope){}
  method(id:string){
    const previous=this.used.get(id);
    if(previous)return previous;
    const text=methods.find(t=>t.startsWith(id+"("));
    need(text,"unsupported AST builder "+id);
    signature(this.base.parent?.()?.child("build"),"pub fn "+text);
    const [args,ret]=text.slice(id.length+"(&self,".length).split(")->"),result=type(ret);
    const params=args.split(",").filter(Boolean).map(p=>type(p).split(":"));
    const contract={types:params.map(p=>p[1]),result,decl:"    "+id+"("+params.map(([n,t])=>n+": "+t).join(", ")+"): "+result+(id==="ty_name"?" & { clone(): Ty }":"")+";"};
    this.used.set(id,contract);
    return contract;
  }
  render(){
    return [...this.used.values()].map(m=>m.decl);
  }
}

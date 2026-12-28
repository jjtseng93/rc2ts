import {Ident,TyKind,Const,Extern} from "../src/expansion-runtime";
import {Path,Safety,type Generics} from "../output/rustc_ast/src/ast.partial";
import type {MetaItem} from "../output/rustc_attr_parsing/src/validate_attr.imports";
import type {Span} from "../src/token-compat";
import type {Attribute,Block,Expr,FnRetTy,FnSig,Item,ItemKind as Kind,Param,Stmt,Ty} from "../src/attr-build-input";

const span:Span={lo:10,hi:20},sigSpan:Span={lo:12,hi:14};
const handler=Ident.new("處理🦀",span);
const meta:MetaItem={kind:{tag:"Word"},path:Path.from_ident(handler),span,unsafety:Safety.Default,is_word(){return true},meta_item_list(){return null}};
class Named {
  constructor(readonly span:Span,readonly name:string){}
  clone(){return new Named(this.span,this.name);}
}
class Session {
  dcx(){return this;}
  emit_err(err:{span:Span}){throw Error("unexpected unsafe annotation");}
  struct_span_err(s:Span,msg:string):never{throw Error(msg);}
}
class Context {
  sess={psess:new Session()};
  dcx(){return this;}
  emit_err(err:{span:Span;message:string}){console.log(err.span.lo,err.message);}
  with_def_site_ctxt(s:Span){return {lo:s.lo+30,hi:s.hi+30};}
  expr_call(span:Span,expr:Expr,args:Expr[]){return {span,expr,args};}
  expr_call_ident(span:Span,ident:Ident,args:Expr[]){console.log(span.lo,ident.name,args.length);return {span,ident,args};}
  expr_name(span:Span,name:string){return new Named(span,name);}
  expr_path(path:{span:Span}){return path;}
  std_path(span:Span,components:string[]){console.log(components.join("::"));return new Named(span,components.join("::"));}
  ty_name(span:Span,name:string){return new Named(span,name);}
  ty(span:Span,kind:TyKind){console.log(kind===TyKind.Never);return {span,kind};}
  param(span:Span,name:string,ty:Ty){return {span,name,ty};}
  fn_decl(inputs:Param[],output:FnRetTy){return {inputs,output};}
  block_expr(expr:Expr){return {span:expr.span,expr};}
  item_fn(sig:FnSig,ident:Ident,generics:Generics,body:Block|null){
    console.log(ident.name,sig.header.safety.tag,sig.header.constness===Const.No,sig.header.ext===Extern.None,
      sig.decl.inputs.length,sig.decl.output.tag,generics.params.length,generics.where_clause.has_where_token,body?.span.lo);
    return {sig,ident,generics,body};
  }
  attr_word(name:string,span:Span){console.log(name);return new Named(span,name);}
  item(span:Span,attrs:Attribute[],kind:Kind){return {span,attrs,kind};}
  stmt_item(span:Span,data:Item):Stmt{console.log(span.lo);return {span,kind:{tag:"Item",data}};}
  block(span:Span,stmts:Stmt[]){console.log(stmts.length);return {span,stmts};}
  item_const_underscore(span:Span,body:Block):Item{return {span,kind:{tag:"Other",node:body}};}
}
export {Context,Named,handler,span,sigSpan,meta};

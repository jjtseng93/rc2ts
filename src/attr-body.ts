// Attribute expansion with a mutable function body. Both ordinary and
// associated items retain their original owners. Block, expression and
// statement allocation remain operations on the caller's ExtCtxt.
import {includes} from "./clock-inputs";
import {definition,distinct,sections} from "./expansion-bridge";
import {matchArms} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);
function sources(s:RecordScope){
  const base=definition(s,"ExtCtxt","struct","rustc_expand::base"),ast=definition(s,"Fn","struct","rustc_ast::ast");
  definition(s,"Annotatable","enum",base.id);
  const stream=definition(s,"TokenStream","struct","rustc_ast::tokenstream");
  const token=definition(s,"IdentKind","enum","rustc_ast::token");
  definition(s,"Delimiter","enum",token.id);
  for(const id of ["DelimSpan","DelimSpacing"])definition(s,id,"struct",stream.id);
  for(const id of ["Spacing","TokenTree"])definition(s,id,"enum",stream.id);
  for(const id of ["MetaItem","AttrItem","Attribute","DelimArgs"])definition(s,id,"struct",ast.id);
  for(const id of ["AttrArgs","ExprKind","Safety","ItemKind","AssocItemKind"])definition(s,id,"enum",ast.id);
  definition(s,"Span","struct","rustc_span::span_encoding");
  signature(definition(s,"Ident","struct","rustc_span::symbol"),"pub fn new(name:Symbol,span:Span)->Ident");
  signature(token,"Ident(Symbol,IdentKind),");
  signature(stream,"pub fn new(tts:Vec<TokenTree>)->TokenStream");
  signature(stream,"pub fn token_alone(kind:TokenKind,span:Span)->TokenTree");
  signature(stream,"pub fn token_alone(kind:TokenKind,span:Span)->TokenStream");
  signature(stream,"Delimited(DelimSpan,DelimSpacing,Delimiter,TokenStream),");
  signature(stream,"pub fn new(open:Spacing,close:Spacing)->DelimSpacing");
  signature(stream,"pub fn from_single(sp:Span)->Self");
  signature(ast,"pub struct DelimArgs{pub dspan:DelimSpan,pub delim:Delimiter,pub tokens:TokenStream,}");
  signature(ast,"pub struct AttrItem{pub unsafety:Safety,pub path:Path,pub args:AttrArgs,pub span:Span,}");
  signature(ast,"Delimited(DelimArgs),");
  signature(ast,"Loop(Box<Block>,Option<Label>,Span),");
  signature(ast,"pub define_opaque:Option<ThinVec<(NodeId,Path)>>,pub body:Option<Box<Block>>,");
  signature(ast,"pub type AssocItem=Item<AssocItemKind>;");
  signature(ast.parent?.()?.child("attr"),"pub fn is_word(&self)->bool{matches!(self.kind,MetaItemKind::Word)}");
  signature(base,"pub fn dcx(&self)->DiagCtxtHandle<'a>");
  const errors=definition(s,"rustc_errors::DiagCtxtHandle","struct","rustc_errors");
  signature(errors,"pub fn struct_span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->Diag<'a>");
  signature(errors.find(["Diag"])?.owner,"pub fn emit(mut self)");
  const build=base.parent?.()?.child("build");
  for(const method of [
    "path_ident(&self,span:Span,id:Ident)->Path",
    "stmt_expr(&self,expr:Box<ast::Expr>)->ast::Stmt",
    "block(&self,span:Span,stmts:ThinVec<ast::Stmt>)->Box<ast::Block>",
    "expr(&self,span:Span,kind:ast::ExprKind)->Box<ast::Expr>",
    "expr_block(&self,b:Box<ast::Block>)->Box<ast::Expr>",
    "attr_nested_word(&self,outer:Symbol,inner:Symbol,span:Span)->ast::Attribute",
    "attr_nested(&self,inner:AttrItem,span:Span)->ast::Attribute"
  ])signature(build,"pub fn "+method);
  const thin=s.find(["ThinVec"]);
  need(thin?.owner.id==="thin_vec"&&thin.name==="ThinVec"&&thin.kind==="struct","unverified ThinVec");
  need(thin.owner.registry?.startsWith("thin-vec-")&&includes(thin.owner.packageTokens?.()??[],"pub const fn new()->ThinVec<T>"),"ThinVec::new");
  need(["Some","None","Vec","vec"].every(id=>s.prelude(id))&&!s.macro(["vec"]),"expansion prelude");
  return {base,ast};
}

function issue(c:MethodSyntax,a:Capture){
  c.need(a.cx,".","dcx","(",")",".","struct_span_err","(",a.sp,",");
  const msg=stringToken(c.take());need(msg!==undefined,"diagnostic string");
  c.need(")",".","emit","(",")",";");
  return a.cx+".dcx().struct_span_err("+a.sp+", "+quote(msg)+").emit();";
}

function dispatch(body:Row,a:Capture,base:RecordScope,ast:RecordScope){
  const c=new MethodSyntax(body);
  c.need("pub","(","crate",")","fn");a.entry=typeName(c.take());
  requireShape(c.group("("),"@cx:&mut ExtCtxt<'_>,@sp:Span,@meta:&MetaItem,mut @item:Annotatable,",a);
  c.need("->","Vec","<","Annotatable",">","{","if","!",a.meta,".","is_word","(",")","{");
  const badMeta=issue(c,a);c.need("}","let","mut");a.flag=typeName(c.take());
  c.need("=","false",";","match",a.item);
  const arms=matchArms(c.group("{")),last=arms.pop();
  need(last&&shape(last.pattern,"_")&&shape(last.value,"{}")&&arms.length,"missing attribute match fallback");
  const seen=new Set<string>(),lines:Row=[];
  for(const arm of arms){
    const assoc=arm.pattern[2]==="AssocItem",tag=assoc?"AssocItem":"Item",slot=assoc?"assoc":"item";
    const p:Capture={...a};
    requireShape(arm.pattern,"Annotatable::"+tag+"(ref mut @inner"+(assoc?",_":"")+")",p);
    need(!seen.has(slot),"duplicate match arm");seen.add(slot);
    signature(base,tag+"(Box<ast::"+tag+">"+(assoc?",AssocCtxt":"")+"),");
    const kind=tag+"Kind",d=ast.source().items.get(kind)!;
    need(parts(d.row.slice(d.row.indexOf("{")+1,-1)).some(r=>shape(r,"Fn(Box<Fn>)")),"function payload");
    requireShape(arm.value,`{if let ${kind}::Fn(ref mut @func)=@inner.kind{
      @rewrite(@cx,@sp,@func); @flag=true;
    }}`,p);
    a.rewrite=p.rewrite;
    lines.push(substitute(`if (@item.${slot}) {
    let kind = @item.${slot}.kind.input;
    if (kind.tag === "Fn") {
        @rewrite(@cx, @sp, kind.node);
        @flag = true;
    }
}`,a));
  }
  c.need("if","!",a.flag,"{");
  const badItem=issue(c,a);c.need("}","vec","!","[",a.item,"]","}");c.done();
  distinct([a.cx,a.sp,a.meta,a.item,a.flag,a.rewrite,"kind"]);
  return [substitute("export function @entry(@cx: ExtCtxt, @sp: Span, @meta: MetaItem, @item: Annotatable): Vec<Annotatable> {",a),
    substitute("    if (!@meta.is_word()) {",a),"        "+badMeta,"    }",
    substitute("    let @flag = false;",a),indent(lines.join(" else ")),substitute("    if (!@flag) {",a),"        "+badItem,"    }",
    substitute("    return [@item];",a),"}"].join("\n");
}

class NestedTokens{
  readonly symbols=new Map<string,string>();
  constructor(readonly scope:RecordScope){}
  symbol(key:string){
    const value=this.scope.find(["sym",key])?.symbolValue;
    need(value!==undefined,"unknown nested symbol "+key);
    this.symbols.set(typeName(key),value);
    return "sym."+key;
  }
  member(name:string,id:string){
    need(this.scope.variant([name,id])?.name===name&&id!=="Invisible","invalid token member "+id);
    return name+"."+typeName(id);
  }
  token(row:Row,sp:string,tree:boolean):string{
    const owner=tree?"TokenTree":"TokenStream";
    const ident=shape(row,owner+"::token_alone(token::Ident(sym::@name,IdentKind::@mode),@sp)",{sp});
    if(ident){
      return owner+".token_alone(new TokenPair(token.Ident, "+this.symbol(ident.name)+", "+this.member("IdentKind",ident.mode)+"), "+sp+")";
    }
    const c=new MethodSyntax(row);
    if(!tree){
      c.need("TokenStream","::","new","(","vec","!");
      const items=parts(c.group("["),true).map(r=>this.token(r,sp,true));
      c.need(")");c.done();
      return "TokenStream.new(token_vec([\n"+indent(items.join(",\n"))+"\n]))";
    }
    c.need("TokenTree","::","Delimited");const p=parts(c.group("("),true);c.done();
    need(p.length===4,"delimited tree");
    requireShape(p[0],"DelimSpan::from_single(@sp)",{sp});
    const spacing=shape(p[1],"DelimSpacing::new(Spacing::@open,Spacing::@close)"),delim=shape(p[2],"Delimiter::@kind");
    need(spacing&&delim,"delimiter spacing");
    return "TokenTree.Delimited(\n"+indent([
      "DelimSpan.from_single("+sp+")",
      "DelimSpacing.new("+this.member("Spacing",spacing.open)+", "+this.member("Spacing",spacing.close)+")",
      this.member("Delimiter",delim.kind),this.token(p[3],sp,false)
    ].join(",\n"))+"\n)";
  }
  nested(body:Row,a:Capture){
    const c=new MethodSyntax(body);c.need("fn");a.make=typeName(c.take());
    const b:Capture={make:a.make};
    requireShape(c.group("("),"@cx:&mut ExtCtxt<'_>,@sp:Span",b);
    c.need("->","Attribute","{","let");b.tokens=typeName(c.take());
    c.need("=");const stream=this.token(c.rest().slice(0,c.rest().indexOf(";")),b.sp,false);
    c.need(...c.rest().slice(0,c.rest().indexOf(";")),";");
    requireShape(c.rest(),`@cx.attr_nested(AttrItem{
      unsafety:Safety::Default,path:@cx.path_ident(@sp,Ident::new(sym::@outer,@sp)),
      args:AttrArgs::Delimited(DelimArgs{dspan:DelimSpan::from_single(@sp),delim:Delimiter::@kind,tokens:@tokens,}),span:@sp,
    },@sp,)}`,b);
    this.symbol(b.outer);this.member("Delimiter",b.kind);this.member("Safety","Default");
    distinct([b.cx,b.sp,b.tokens,"sym","TokenStream","Ident"]);
    return [substitute("function @make(@cx: ExtCtxt, @sp: Span): Attribute {",b),
      indent("let "+b.tokens+" = "+stream+";"),
      substitute(`    return @cx.attr_nested(record<AttrItem>({
        unsafety: Safety.Default,
        path: @cx.path_ident(@sp, Ident.new(sym.@outer, @sp)),
        args: record<AttrArgs>({ tag: "Delimited", value: record<DelimArgs>({
            dspan: DelimSpan.from_single(@sp), delim: Delimiter.@kind, tokens: @tokens,
        }) }),
        span: @sp,
    }), @sp);
}`,b)].join("\n");
  }
}

function rewrite(body:Row,a:Capture,nested:NestedTokens){
  const b:Capture={rewrite:a.rewrite,make:a.make};
  const c=new MethodSyntax(body);c.need("fn",a.rewrite);
  requireShape(c.group("("),"@cx:&mut ExtCtxt<'_>,@sp:Span,@func:&mut Fn",b);
  c.need("{","let","Some","(");b.old=typeName(c.take());
  c.need(")","=",b.func,".","body",".","take","(",")","else","{","return",";","}",";");
  const rows=partsOfBlock(c.rest().slice(0,-1));need(c.rest().at(-1)==="}","function end");
  const declarations=rows.splice(0,4);
  need(declarations.length===4&&rows.length>=2,"body replacement");
  requireShape(declarations[0],"let mut @expr=@cx.expr_block(@old)",b);
  requireShape(declarations[1],"@expr.attrs.push(@make(@cx,@sp))",b);
  requireShape(declarations[2],"let mut @loop=@cx.expr(@sp,ExprKind::Loop(@cx.block(@sp,ThinVec::new()),None,@sp))",b);
  requireShape(declarations[3],"@loop.attrs.push(@cx.attr_nested_word(sym::@outer,sym::@inner,@sp))",b);
  nested.symbol(b.outer);nested.symbol(b.inner);
  requireShape(rows.shift()!,"let mut @stmts=ThinVec::new()",b);
  requireShape(rows.pop()!,"@func.body=Some(@cx.block(@sp,@stmts))",b);
  distinct([b.cx,b.sp,b.func,b.expr,b.loop,b.stmts,b.make,"body","record","Some","None","sym","ThinVec"]);
  const remaining=new Set([b.expr,b.loop]);
  const calls=rows.map(r=>{
    const p=shape(r,"@stmts.push(@cx.stmt_expr(@value))",{...b});
    need(p&&remaining.delete(p.value),"moved expression");
    return substitute("@stmts.push(@cx.stmt_expr(@value));",p);
  });
  need(!remaining.size,"unused statement");
  return substitute(`function @rewrite(@cx: ExtCtxt, @sp: Span, @func: Fn) {
    let body = @func.body;
    if (body === undefined) throw TypeError("missing Fn.body");
    @func.body = null;
    if (!body) return;
    let @expr = @cx.expr_block(body);
    @expr.attrs.push(@make(@cx, @sp));
    let @loop = @cx.expr(@sp, record<ExprKind>({ tag: "Loop", block: @cx.block(@sp, ThinVec.new()), label: None, span: @sp }));
    @loop.attrs.push(@cx.attr_nested_word(sym.@outer, sym.@inner, @sp));
    let @stmts = ThinVec.new<Stmt>();
${indent(calls.join("\n"))}
    @func.body = Some(@cx.block(@sp, @stmts));
}`,b);
}

function partsOfBlock(row:Row){
  const rows:Row[]=[];
  for(let i=0;i<row.length;){
    const j=row.indexOf(";",i);
    need(j>=i,"unterminated statement");rows.push(row.slice(i,j));i=j+1;
  }
  return rows;
}

function imports(sym:Map<string,string>){
  return [
    'export { token, TokenPair, Delimiter, IdentKind, DelimSpacing, DelimSpan, Spacing, TokenStream, StreamTree as TokenTree, token_vec, Safety, Ident, type Span, Annotatable } from "@rc2ts/expand";',
    'import type { DelimSpan, TokenStream, Span, Path, Safety, Delimiter, Ident } from "@rc2ts/expand";',
    'export { Vec as ThinVec, Vec, Some, None, record } from "@rc2ts/compat";',
    'export const sym = { '+[...sym].map(([k,v])=>k+": "+quote(v)).join(", ")+' };',
    'export interface MetaItem { is_word(): boolean }',
    'export interface Attribute { span: Span }',
    'export interface Stmt { span: Span }',
    'export interface Block { span: Span; stmts: Stmt[] }',
    'export interface Expr { span: Span; attrs: Attribute[] }',
    'export interface Fn { body?: Block | null }',
    'export interface DelimArgs { dspan: DelimSpan; delim: Delimiter; tokens: TokenStream }',
    'export type AttrArgs = { tag: "Delimited"; value: DelimArgs };',
    'export interface AttrItem { unsafety: Safety; path: Path; args: AttrArgs; span: Span }',
    'export type ExprKind = { tag: "Loop"; block: Block; label: null; span: Span };',
    'export interface ExtCtxt {',
    '    dcx(): { struct_span_err(span: Span, msg: string): { emit(): void } };',
    '    path_ident(span: Span, id: Ident): Path;',
    '    attr_nested(inner: AttrItem, span: Span): Attribute;',
    '    attr_nested_word(outer: string, inner: string, span: Span): Attribute;',
    '    expr_block(b: Block): Expr;',
    '    expr(span: Span, kind: ExprKind): Expr;',
    '    block(span: Span, stmts: Stmt[]): Block;',
    '    stmt_expr(expr: Expr): Stmt;',
    '}',""
  ].join("\n");
}

export function bodyExpansion(input:Row,ctx:RecordIndex){
  const r=sections(input);
  if(r.items.length!==3)return;
  const a:Capture={};
  const d:Directives={uses:[],modules:[]};
  for(let i=0;i<r.imports.length;)i=readDirective(r.imports,i,d);
  const expected=new Set(["token","Delimiter","IdentKind","DelimSpacing","DelimSpan","Spacing","TokenStream","TokenTree",
    "AttrArgs","AttrItem","Attribute","DelimArgs","ExprKind","Fn","MetaItem","ItemKind","AssocItemKind","Safety",
    "rustc_expand::base","Ident","Span","sym","ThinVec"]);
  need(!d.modules.length,"unexpected submodule");
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&expected.delete(u.glob?path:u.local),"unexpected import");
    if(u.glob){need(path==="rustc_expand::base","unsupported glob");continue;}
    if(["sym","token"].includes(u.local)){
      need(path===(u.local==="sym"?"rustc_span::sym":"rustc_ast::token"),"unknown module");
    }else{
      const b=ctx.scope.find(u.path),local=ctx.scope.find([u.local]);
      need(local&&b&&b.owner===local.owner&&b.name===local.name&&b.kind===local.kind,"unresolved path "+path);
    }
  }
  need(!expected.size,"missing import");
  const {base,ast}=sources(ctx.scope),nested=new NestedTokens(ctx.scope);
  const [first,second,third]=r.items;
  const methods=[dispatch(first.body,a,base,ast),nested.nested(second.body,a),rewrite(third.body,a,nested)];
  const names=["token","TokenPair","Delimiter","IdentKind","DelimSpacing","DelimSpan","Spacing","TokenStream","TokenTree","token_vec",
    "AttrArgs","AttrItem","Attribute","DelimArgs","ExprKind","Fn","MetaItem","Safety","ExtCtxt","Annotatable","Ident","Span","sym",
    "ThinVec","Stmt","Vec","Some","None","record"];
  distinct([...names,a.entry,a.make,a.rewrite]);
  const spec=ctx.provide(ctx.scope,"imports",imports(nested.symbols));
  return [...r.header,'import { '+names.join(", ")+' } from '+quote(spec)+';',
    ...r.items.flatMap((item,i)=>["",...item.docs,...item.comments,methods[i]]),...r.footer,""].join("\n");
}

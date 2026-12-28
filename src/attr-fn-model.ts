import {diagnostic} from "./attr-builder";
import {BuildMethods,thinVector} from "./attr-build-model";
import type {BuilderState} from "./attr-build-calls";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

// Validate a function builder's borrowed inputs and all of the ordered
// push expansions. The builder methods themselves remain on &mut ExtCtxt.
export function functionInputs(s:RecordScope,names:string[]):BuilderState{
  const base=definition(s,"ExtCtxt","struct","rustc_expand::base"),ast=definition(s,"ast::MetaItem","struct","rustc_ast::ast");
  definition(s,"Annotatable","enum",base.id);
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"DUMMY_SP","const","rustc_span::span_encoding");
  const symbol=definition(s,"Ident","struct","rustc_span::symbol");
  signature(symbol,"pub fn with_dummy_span(name:Symbol)->Ident{Ident::new(name,DUMMY_SP)}");
  const stream=definition(s,"TokenStream","struct","rustc_ast::tokenstream"),token=definition(s,"Token","struct","rustc_ast::token");
  for(const k of ["IdentKind","Delimiter","TokenKind"])definition(s,k,"enum",token.id);
  definition(s,"TokenTree","enum",stream.id);
  definition(s,"Spacing","enum",stream.id);
  definition(s,"DelimSpan","struct",stream.id);
  signature(token,"pub const fn new(kind:TokenKind,span:Span)->Self");
  signature(token,"Ident(Symbol,IdentKind),");
  signature(stream,"Token(Token,Spacing),");
  signature(stream,"pub fn from_single(sp:Span)->Self");
  signature(stream,"impl FromIterator<TokenTree> for TokenStream{fn from_iter<I:IntoIterator<Item=TokenTree>>(iter:I)->Self{TokenStream::new(iter.into_iter().collect::<Vec<TokenTree>>())}}");
  signature(base,"pub fn span(&self)->Span");
  signature(base,"pub fn with_def_site_ctxt(&self,span:Span)->Span");
  signature(base,"pub sess:&'a Session,");
  signature(base,"Item(Box<ast::Item>),");
  signature(base,"Stmt(ast::Stmt),");
  const session=base.find(["Session"])?.owner;
  signature(session,"pub psess:ParseSess,");
  signature(session,"pub opts:config::Options,");
  signature(session,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
  signature(session?.find(["DiagCtxtHandle"])?.owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  signature(session?.find(["ParseSess"])?.owner,"pub attr_id_generator:AttrIdGenerator,");
  signature(ast.parent?.()?.child("attr"),"pub fn mk_attr_id(&self)->AttrId");
  const config=definition(s,"Offload","enum","rustc_session::config");
  signature(config,"pub enum Offload{Device(String),Host,DeviceImage(String),HostMetadata(String),}");
  const options=config.parent?.()?.child("options");
  signature(options,"unstable_opts:UnstableOptions[SUBSTRUCT]");
  signature(options,"offload:Vec<crate::config::Offload>=(Vec::new(),parse_offload,[TRACKED],");
  signature(ast,"Item(Box<Item>),");
  signature(ast,"Fn(Box<Fn>),");
  signature(ast,"pub struct Item<K=ItemKind>{pub attrs:AttrVec,pub id:NodeId,pub span:Span,pub vis:Visibility,pub kind:K,");
  signature(ast,"pub struct Fn{pub defaultness:Defaultness,pub ident:Ident,pub generics:Generics,pub sig:FnSig,");
  signature(ast,"pub body:Option<Box<Block>>,");
  signature(ast,"pub struct FnSig{pub header:FnHeader,pub decl:Box<FnDecl>,pub span:Span,}");
  signature(ast,"pub struct Visibility{pub kind:VisibilityKind,pub span:Span,}");
  signature(ast,"pub struct Generics{pub params:ThinVec<GenericParam>,pub where_clause:WhereClause,pub span:Span,}");
  signature(ast,"pub struct Block{pub stmts:ThinVec<Stmt>,pub id:NodeId,pub rules:BlockCheckMode,pub span:Span,}");
  signature(ast,"impl NormalAttr{pub fn from_ident(ident:Ident)->Self{Self{item:AttrItem{unsafety:Safety::Default,path:Path::from_ident(ident),args:AttrArgs::Empty,span:ident.span,},tokens:None,}}}");
  signature(ast,"pub fn from_abi(abi:Option<StrLit>,span:Span)->Extern{match abi{Some(name)=>Extern::Explicit(name,span),None=>Extern::Implicit(span),}}");
  signature(ast,"pub inputs:ThinVec<Param>,");
  signature(ast,"pub pat:Box<Pat>,");
  for(const id of ["Visibility","Generics","FnSig","Block","Attribute","NormalAttr","AttrItem"]){
    need(ast.source().items.get(id)?.attrs.some(row=>row[0]==="derive"&&row.includes("Clone")),"derived Clone "+id);
  }
  need(["Some","None","Default","Clone","Vec","vec","matches","unreachable","Option","Box"].every(id=>s.prelude(id))&&
    ["vec","matches","unreachable"].every(id=>!s.macro([id])),"builder prelude");
  thinVector(s,1);thinVector(s,2);
  const methods=new BuildMethods(base);
  for(const m of ["item_fn","item","stmt_item","expr_macro_call","macro_call","std_path","stmt_expr","block","pat_wild"])methods.method(m);
  return {scope:s,methods,symbols:new Map(),calls:new Map(),reserved:new Set(names)};
}
export function functionImports(ctx:RecordIndex,state:BuilderState,diag:string){
  const symbols=[...state.symbols].map(([k,v])=>k+": "+JSON.stringify(v)).join(", ");
  const api=["Item","Fn","FnSig","Generics","Block","Stmt","Attribute","Pat","ItemKind","Path"].map(k=>"type "+k+" = ast."+k+";");
  return ctx.provide(ctx.scope,"imports",[
    'import { diagnostics as host, fnInput as ast, builder, type Span, type Ident, type MacCall, type Expr, type Delimiter, type TokenStream } from "@rc2ts/expand";',
    'import type { Symbol } from "@rc2ts/compat";',
    'export { Delimiter, IdentKind, Token, token as TokenKind, TokenPair, DelimSpan, Spacing, TokenStream, StreamTree as TokenTree, TokenVec, DUMMY_SP, Ident, type Span } from "@rc2ts/expand";',
    'export { type Option, type Vec, None, Some, unreachable } from "@rc2ts/compat";',
    'export { ast };',
    'export { FnAnnotatable as Annotatable } from "@rc2ts/expand";',
    'export const thin_vec = builder.thin_vec;',
    'export const diagnostics = { '+diagnostic(ctx.scope,diag)+' };',
    'export const sym = { '+symbols+' };',
    'export type Offload = {tag:"Host"} | {tag:"Device"|"DeviceImage"|"HostMetadata"; value:string};',
    ...api,
    'export interface ExtCtxt {',
    '    sess: { opts: { unstable_opts: { offload: readonly Offload[] } };',
    '        dcx(): { emit_err(err: {span:Span; message:string}): unknown };',
    '        psess: { attr_id_generator: { mk_attr_id(): ast.AttrId } } };',
    '    with_def_site_ctxt(span: Span): Span;',
    ...state.methods.render(),
    '}',''
  ].join("\n"));
}

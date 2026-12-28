// Attribute modifiers can receive a top-level item or the same item
// nested in a statement. Keep that distinction when wrapping new items.
import {buildTableMethods,methodTable} from "./attr-build-methods";
import {BuilderBlock,symbol,type BuilderState} from "./attr-build-calls";
import {buildInputs,BuildMethods,wordValidator} from "./attr-build-model";
import {definition,distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";
import {substitute} from "./visitor-walker";

const quote=(text:string)=>JSON.stringify(text);
export function diagnostic(s:RecordScope,key:string){
  const b=s.find(["diagnostics",key]),d=b?.owner.source().items.get(key);
  need(b?.name===key&&b.kind==="struct"&&d&&d.attrs.some(t=>shape(t,"derive(Diagnostic)")),"derived span diagnostic");
  const attr=d.attrs.find(t=>t[0]==="diag"),message=attr?.length===4?stringToken(attr[2]):undefined;
  need(message!==undefined&&!/[{}]/.test(message),"literal diagnostic");
  if(d.row.includes("attr")){
    const c=new MethodSyntax(d.row.slice(d.start+2));
    c.need("{","#","[","primary_span","]","pub","(","crate",")","span",":","Span",",","#","[","label","(");
    const label=stringToken(c.take());c.need(")","]","#","[","suggestion","(");
    const suggestion=stringToken(c.take());c.need(",","code","=");
    const code=stringToken(c.take());c.need(",","applicability","=",'"maybe-incorrect"',")","]","pub","(","crate",")","attr",":","Span",",","}");
    c.done();
    need(label&&suggestion&&code!==undefined&&!/[{}]/.test(label+suggestion+code),"attribute labels");
    return key+": ({span, attr}: {span: Span; attr: Span}) => ({ span, attr, message: "+quote(message)+
      ", label: "+quote(label)+", suggestion: "+quote(suggestion)+", code: "+quote(code)+", applicability: Applicability.MaybeIncorrect })";
  }
  requireShape(d.row.slice(d.start+2),"{#[primary_span] pub(crate) span:Span,}",{});
  return key+": ({span}: {span: Span}) => host.primary_span(span, "+quote(message)+")";
}

function provider(state:BuilderState,ctx:RecordIndex,a:Capture){
  const s=ctx.scope,validator=wordValidator(ctx,a.validate,symbol(state,a.key));
  const owner=definition(s,"global_fn_name","fn","rustc_ast::expand::allocator"),full=ctx.load(owner);
  need(full&&full.includes("export function global_fn_name("),"translated allocator names");
  const alloc=ctx.link(owner,owner.id.replaceAll("::","/"));
  const table=!!a.table;
  if(table){
    methodTable(s,definition(s,"ast::MetaItem","struct","rustc_ast::ast"),owner);
    need(full.includes("export const ALLOCATOR_METHODS:")&&full.includes("export enum AllocatorTy"),"exported methods");
  }else{
    definition(s,"ALLOC_ERROR_HANDLER","const",owner.id);
    need(full.includes("export const ALLOC_ERROR_HANDLER:"),"exported handler");
  }
  const diagnostics=[diagnostic(s,a.diag)];
  if(table)diagnostics.push(diagnostic(s,a.forbid));
  return ctx.provide(s,"imports",[
    'import { diagnostics as host, builder, type Span, type Ident, type TyKind, type Generics } from "@rc2ts/expand";',
    'import type { Symbol } from "@rc2ts/compat";',
    'import type { ParseSess } from '+quote(validator.inputs)+';',
    'export { ast } from '+quote(validator.inputs)+';',
    'export { '+a.validate+' } from '+quote(validator.link)+';',
    ...table?[
      'import { Applicability } from '+quote(validator.inputs)+';',
      'import type { Mutability } from "@rc2ts/expand";',
      'export { Mutability } from "@rc2ts/expand";',
      'export { ALLOCATOR_METHODS, type AllocatorMethod, type AllocatorMethodInput, AllocatorTy, global_fn_name } from '+quote(alloc)+';',
      'export { panic, unreachable, Vec as ThinVec } from "@rc2ts/compat";',
      'export type Param = builder.Param;',
      'export type Expr = builder.Expr;',
      'export type Ty = builder.Ty;'
    ]:['export { ALLOC_ERROR_HANDLER, global_fn_name } from '+quote(alloc)+';'],
    'export { type Span, Ident, TyKind, Safety, type FnHeader, Const, Extern, DUMMY_SP } from "@rc2ts/expand";',
    'export { Some, Symbol, type Vec } from "@rc2ts/compat";',
    'export import Annotatable = builder.Annotatable;',
    'export const { thin_vec, FnRetTy, ItemKind } = builder;',
    'export type Stmt = builder.Stmt;',
    'export type FnSig = builder.FnSig;',
    'export const sym = { '+[...state.symbols].sort().map(([k,v])=>k+": "+quote(v)).join(", ")+' } as const;',
    'export const diagnostics = { '+diagnostics.join(", ")+' };',
    'export interface ExtCtxt {',
    '    sess: { psess: ParseSess };',
    '    dcx(): { emit_err(error: {span: Span; message: string}): unknown };',
    '    with_def_site_ctxt(span: Span): Span;',
    ...state.methods.render().sort().map(r=>r.replace(/\b(Path|Ty|Expr|Block|Param|FnRetTy|FnDecl|Fn|ItemKind|Item|Attribute)\b/g,"builder.$1")),
    '}',""
  ].join("\n"));
}
function main(state:BuilderState,row:Row,a:Capture){
  const c=new MethodSyntax(row);
  c.need("pub","(","crate",")","fn");
  a.entry=typeName(c.take());
  requireShape(c.group("("),"@cx:&mut ExtCtxt<'_>,@sp:Span,@meta:&ast::MetaItem,@item:Annotatable,",a);
  c.need("->","Vec","<","Annotatable",">","{");
  c.need(a.validate);
  requireShape(c.group("("),"@cx,@meta,sym::@key",a);
  c.need(";","let");a.orig=typeName(c.take());
  c.need("=",a.item,".","clone","(",")",";","let");
  requireShape(c.group("("),"@node,@id,@flag,@pos",a);
  c.need("=","if","let","Annotatable","::","Item","(",a.node,")","=","&",a.item,"&&","let");
  const table=!!a.table;
  const pattern=(flag:boolean)=>table?
    "ItemKind::Static(ast::StaticItem{ident,ty,..})=&@node.kind{(@node,*ident,"+flag+",@cx.with_def_site_ctxt(ty.span))}":
    "ItemKind::Fn(@data)=&@node.kind{(@node,@data.ident,"+flag+",@cx.with_def_site_ctxt(@data.sig.span))}";
  const rest=c.rest(),offset=rest.indexOf("else");
  requireShape(rest.slice(0,offset),pattern(false),a);
  const tail=new MethodSyntax(rest.slice(offset));
  tail.need("else","if","let","Annotatable","::","Stmt","(");a.stmt=typeName(tail.take());
  tail.need(")","=","&",a.item,"&&","let","StmtKind","::","Item","(",a.node,")","=","&",a.stmt,".","kind","&&","let");
  const r=tail.rest(),end=r.indexOf("else");
  requireShape(r.slice(0,end),pattern(true),a);
  const check=table?`if let Some(@attr)=@node.attrs.iter().find(|@x|@x.has_name(sym::@mark)){
    @cx.dcx().emit_err(diagnostics::@forbid{span:@node.span,attr:@attr.span});
    return vec![@orig];
  }`:"";
  const methods=table?"@table.iter().map(|@method|@make(@cx,@span,@pos,@id,@method)).collect()":"thin_vec![@make(@cx,@id,@span,@pos)]";
  requireShape(r.slice(end),`else{
    @cx.dcx().emit_err(diagnostics::@diag{span:@item.span()});
    return vec![@orig];
  };
  ${check}
  let @span=@cx.with_def_site_ctxt(@node.span);
  let @stmts=${methods};
  let @constant=@cx.item_const_underscore(@span,@cx.block(@span,@stmts));
  let @constant=if @flag{Annotatable::Stmt(@cx.stmt_item(@span,@constant))}else{Annotatable::Item(@constant)};
  vec![@orig,@constant]}`,a);
  if(table){a.data="static_item";symbol(state,a.mark);}
  const inner=a.item===a.node?"inner":a.node;
  distinct([...state.reserved,a.make,a.entry,a.cx,a.sp,a.meta,a.item,a.orig,inner,a.data,a.id,a.flag,a.pos,a.span,a.stmts,a.constant,"result",...table?[a.attr,a.method]:[]]);
  a.inner=inner;
  const guard=table?`    for (const @attr of @inner.attrs) if (@attr.has_name(sym.@mark)) {
        @cx.dcx().emit_err(diagnostics.@forbid({ span: @inner.span, attr: @attr.span }));
        return [@orig];
    }
`:"";
  const make=table?"Array.from(@table, @method => @make(@cx, @span, @pos, @id, @method))":"thin_vec(@make(@cx, @id, @span, @pos))";
  for(const k of ["item_const_underscore","block","stmt_item"])state.methods.method(k);
  return substitute(`export function @entry(@cx: ExtCtxt, @sp: Span, @meta: ast.MetaItem, @item: Annotatable.${table?"WithAttributes":"Input"}): Vec<Annotatable> {
    @validate(@cx, @meta, sym.@key);
    let @orig = @item.clone();
    let @id: Ident, @flag: boolean, @pos: Span;
    let @inner = @item.tag === "Item" ? @item.item :
        @item.tag === "Stmt" && @item.stmt.kind.tag === "Item" ? @item.stmt.kind.data : null;
    if (@inner && @inner.kind.tag === "${table?"Static":"Fn"}") {
        let @data = @inner.kind.item;
        @id = @data.ident;
        @flag = @item.tag === "Stmt";
        @pos = @cx.with_def_site_ctxt(@data.${table?"ty":"sig"}.span);
    } else {
        @cx.dcx().emit_err(diagnostics.@diag({ span: @item.span() }));
        return [@orig];
    }
${guard}    let @span = @cx.with_def_site_ctxt(@inner.span);
    let @stmts = ${make};
    let @constant = @cx.item_const_underscore(@span, @cx.block(@span, @stmts));
    let result = @flag ? Annotatable.Stmt(@cx.stmt_item(@span, @constant)) : Annotatable.Item(@constant);
    return [@orig, result];
}`,a);
}
function handler(state:BuilderState,row:Row,make:string){
  const c=new MethodSyntax(row),a:Capture={make},block=new BuilderBlock(state);
  c.need("fn",make);
  requireShape(c.group("("),"@cx:&ExtCtxt<'_>,@id:Ident,@span:Span,@pos:Span",a);
  c.need("->","Stmt");
  const body=c.group("{");c.done();
  distinct([a.cx,a.id,a.span,a.pos]);
  block.bind(a.cx,"ExtCtxt");block.bind(a.id,"Ident");block.bind(a.span,"Span");block.bind(a.pos,"Span");
  return [substitute("function @make(@cx: ExtCtxt, @id: Ident, @span: Span, @pos: Span): Stmt {",a),
    block.block(body,"Stmt"),"}"].join("\n");
}

function builderImports(row:Row,a:Capture){
  const d:Directives={uses:[],modules:[]};
  for(let i=0;i<row.length;)i=readDirective(row,i,d);
  const table=d.uses.some(u=>u.local==="AllocatorMethod");
  const paths=new Map([["ast","rustc_ast"],["diagnostics","crate::diagnostics"]]);
  const group=(root:string,ids:Row)=>{for(const id of ids)paths.set(id,root+"::"+id);};
  group("rustc_ast",["FnHeader","FnSig","Generics","ItemKind","Safety","Stmt","StmtKind",...table?["Expr","Mutability","Param","Ty"]:["TyKind"]]);
  group("rustc_ast::expand::allocator",["global_fn_name",...table?["ALLOCATOR_METHODS","AllocatorMethod","AllocatorMethodInput","AllocatorTy"]:["ALLOC_ERROR_HANDLER"]]);
  group("rustc_span",table?["Ident","Span","sym","Symbol"]:["Ident","Span","sym"]);
  group("rustc_expand::base",["Annotatable","ExtCtxt"]);
  group("thin_vec",table?["thin_vec","ThinVec"]:["thin_vec"]);
  need(!d.modules.length,"unexpected builder module");
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.glob&&!u.extern,"builder import visibility");
    if(!a.validate&&path==="crate::util::"+u.local){
      a.validate=typeName(u.local);continue;
    }
    need(paths.get(u.local)===path&&paths.delete(u.local),"unknown builder import "+path);
  }
  need(a.validate&&!paths.size,"missing builder import");
  if(table)a.table="ALLOCATOR_METHODS";
  return table;
}

export function attrBuilder(input:Row,ctx:RecordIndex){
  const r=sections(input),a:Capture=Object.create(null);
  const table=builderImports(r.imports,a);
  need(r.items.length===(table?5:2),"builder items");
  const {base,ast}=buildInputs(ctx.scope);
  if(!table){
    definition(ctx.scope,"TyKind","enum",ast.id);
    need(ctx.scope.variant(["TyKind","Never"])?.name==="TyKind","never type");
  }
  const names=["ALLOC_ERROR_HANDLER","global_fn_name","ast","FnHeader","FnSig","ItemKind","Safety","Stmt","TyKind",
    "Annotatable","ExtCtxt","Ident","Span","sym","thin_vec","diagnostics",a.validate,"Vec","Some","Symbol","DUMMY_SP","Const","Extern","FnRetTy"];
  if(table){
    names.splice(names.indexOf("TyKind"),1);
    names.splice(0,1,"ALLOCATOR_METHODS","AllocatorMethod","AllocatorMethodInput","AllocatorTy");
    names.push("Expr","Mutability","Param","Ty","ThinVec","panic","unreachable");
  }
  const state:BuilderState={scope:ctx.scope,methods:new BuildMethods(base),symbols:new Map(),calls:new Map(),reserved:new Set(names)};
  const methods=[main(state,r.items[0].body,a)];
  if(table)methods.push(...buildTableMethods(state,r.items.slice(1).map(v=>v.body),a.make));
  else methods.push(handler(state,r.items[1].body,a.make));
  distinct([...names,a.make,a.entry]);
  const spec=provider(state,ctx,a);
  return [...r.header,'import { '+names.join(", ")+' } from '+quote(spec)+';',
    ...r.items.flatMap((item,i)=>["",...item.docs,...item.comments,methods[i]]),...r.footer,""].join("\n");
}

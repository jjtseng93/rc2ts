import {functionInputs,functionImports} from "./attr-fn-model";
import {BuilderBlock,symbol,type BuilderState} from "./attr-build-calls";
import {distinct,sections} from "./expansion-bridge";
import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";
const names=["ast","Delimiter","IdentKind","Token","TokenKind","DelimSpan","Spacing","TokenStream","TokenTree","Annotatable",
  "ExtCtxt","Offload","DUMMY_SP","Ident","Span","sym","thin_vec","diagnostics","Option","Some","None","Vec","TokenVec","TokenPair","unreachable"];
// A session flag test over the full list, preserving payloads in the
// caller. Only the tag participates in this pattern.
function testFlag(row:Row,a:Capture){
  requireShape(row,"fn @test(@context:&mut ExtCtxt<'_>)->bool{@context.sess.opts.unstable_opts.offload.iter().any(|@o|matches!(@o,Offload::@flag(_)))}",a);
  distinct([a.context,...names]);
  need(["Device","DeviceImage","HostMetadata"].includes(a.flag),"offload payload");
  return substitute(`function @test(@context: ExtCtxt): boolean {
    return @context.sess.opts.unstable_opts.offload.some((@o: Offload) => @o.tag === "@flag");
}`,a);
}
function outer(row:Row,a:Capture){
  requireShape(row,`fn @outer(@normal:&Box<ast::NormalAttr>,@id:ast::AttrId,@s:Span)->ast::Attribute{
    let @style=ast::AttrStyle::@attrStyle;
    let @kind=ast::AttrKind::Normal(@normal.clone());
    ast::Attribute{kind,id,style,span}
  }`,a);
  need(a.id==="id"&&a.s==="span"&&a.kind==="kind"&&a.style==="style"&&["Outer","Inner"].includes(a.attrStyle),"attribute record shorthand");
  distinct([a.outer,a.normal,a.id,a.s,a.style,a.kind,"ast"]);
  // Call sites pass fresh, last-use records only. The shared attribute is
  // copied below by recreating its pure initializer with the original ID.
  return substitute(`function @outer(@normal: ast.NormalAttr, id: ast.AttrId, span: Span): ast.Attribute {
    let style = ast.AttrStyle.@attrStyle;
    let kind = ast.AttrKind.Normal(@normal);
    return { kind, id, style, span };
}`,a);
}
function extract(row:Row,a:Capture){
  requireShape(row,`fn @extract(@input:&Annotatable,)->Option<(ast::Visibility,ast::FnSig,Ident,ast::Generics,Option<Box<ast::Block>>)>{
    let @found=match @input{
      Annotatable::Item(@i)=>Some((&@i.kind,&@i.vis)),
      Annotatable::Stmt(@st) if let ast::StmtKind::Item(@j)=&@st.kind=>{Some((&@j.kind,&@j.vis))}
      _=>None,};
    if let Some((@k,@v))=@found && let ast::ItemKind::Fn(@f)=@k{
      Some((@v.clone(),@f.sig.clone(),@f.ident,@f.generics.clone(),@f.body.clone(),))
    }else{None}
  }`,a);
  distinct([a.input,a.f,a.k,a.v,a.found,...names]);
  return substitute(`function @extract(@input: Annotatable): Option<ast.FunctionParts<ast.Visibility, ast.FnSig, ast.Generics, Option<ast.Block>>> {
    let @found = @input.tag === "Item" ? @input.item
        : @input.tag === "Stmt" && @input.stmt.kind.tag === "Item" ? @input.stmt.kind.data : None;
    if (@found !== None) {
        let @k = @found.kind, @v = @found.vis;
        if (@k.tag === "Fn") {
            let @f = @k.item;
            return new ast.FunctionParts(@v.clone(), @f.sig.clone(), @f.ident, @f.generics.clone(), @f.body?.clone() ?? None);
        }
    }
    return None;
}`,a);
}
function wrap(row:Row,a:Capture,clone:boolean){
  const b:Capture={cx:a.cx,span:a.span,item:a.item,vis:a.vis,fn:clone?a.first:a.second,attr:a.attr,extra:a.extra};
  const texts:Row=[];
  const body=row.map(t=>{
    const text=stringToken(t);if(text===undefined)return t;
    texts.push(text);return '"$"';
  });
  requireShape(body,`let @out={let mut @tmp=@cx.item(@span,thin_vec![@attr${clone?".clone()":",@extra"}],ast::ItemKind::Fn(@fn)${clone?"":","});
    @tmp.vis=@vis${clone?".clone()":""};
    match &@item{Annotatable::Item(_)=>Annotatable::Item(@tmp),
      Annotatable::Stmt(_)=>Annotatable::Stmt(@cx.stmt_item(@span,@tmp)),
      _=>{unreachable!("$")}}}`,b);
  need(texts.length===1&&!/[{}]/.test(texts[0]),"unreachable literal");
  distinct([b.tmp,b.out,b.item,b.cx,b.vis,b.fn,b.span,b.attr,"ast","Annotatable","unreachable","thin_vec",...(clone?[a.outer,"Ident","sym","DUMMY_SP"]:[b.extra])]);
  a[clone?"left":"right"]=b.out;
  const attrs=clone?substitute("@outer(ast.NormalAttr.from_ident(Ident.new(sym.@key, DUMMY_SP)), @attr.id, @span)",a):b.attr+", "+b.extra;
  return substitute(`let @out: Annotatable;
    {
        let @tmp = @cx.item(@span, thin_vec(${attrs}), ast.ItemKind.Fn(@fn));
        @tmp.vis = @vis${clone?".clone()":""};
        if (@item.tag === "Item") @out = Annotatable.Item(@tmp);
        else if (@item.tag === "Stmt") @out = Annotatable.Stmt(@cx.stmt_item(@span, @tmp));
        else unreachable(MESSAGE);
    }`,b).replace("MESSAGE",()=>JSON.stringify(texts[0]));
}
function split(row:Row,a:Capture,state:BuilderState){
  const start=top(row,"{"),c=new MethodSyntax(row.slice(start)),body=c.group("{");c.done();
  requireShape(row.slice(0,start),`pub(crate) fn @entry(@cx:&mut ExtCtxt<'_>,@sp:Span,@meta:&ast::MetaItem,@item:Annotatable,)->Vec<Annotatable>`,a);
  const statements=parts(body,";");
  const take=(pattern:string)=>requireShape(statements.shift()??[],pattern,a);
  take("let @dcx=@cx.sess.dcx()");
  take(`let Some((@vis,@sig,@ident,@generics,@body))=@extract(&@item)else{
      @dcx.emit_err(diagnostics::@diag{span:@item.span()});return vec![@item];}`);
  take("let @span=@cx.with_def_site_ctxt(@sp)");
  take("let mut @first=@cx.item_fn(@sig.clone(),@ident,@generics.clone(),@body)");
  take(`let @ext=ast::Extern::from_abi(Some(ast::StrLit{symbol:sym::@abi,suffix:None,symbol_unescaped:sym::@abi,style:ast::StrStyle::Cooked,span,}),@span,)`);
  need(a.span==="span","span shorthand");
  take("@first.sig.header.ext=@ext");
  take("@first.sig.header.safety=ast::Safety::Unsafe(@span)");
  take("let @marker=Box::new(ast::NormalAttr::from_ident(Ident::with_dummy_span(sym::@key)))");
  take("let @attr=@outer(&@marker,@cx.sess.psess.attr_id_generator.mk_attr_id(),@span,)");
  const left=wrap(statements.shift()??[],a,true);
  const b=new BuilderBlock(state);
  b.bind(a.cx,"ExtCtxt");b.bind(a.span,"Span");b.bind(a.body,"Block | null");
  // Lower the new body with the same type checker as other item builders.
  const lets:Row=[];
  while(statements[0]?.[0]==="let"&&statements[0][1]!=="mut"){
    const next=statements.shift()!;
    need(next[1]===a.body||![a.vis,a.sig,a.ident,a.generics,a.item,a.attr,a.left,a.test,a.outer].includes(next[1]),"shadowed builder input");
    lets.push(b.letBinding(next));
  }
  take("let mut @second=@cx.item_fn(@sig,@ident,@generics,Some(@block))");
  const local=b.arg([a.block],"Block");
  need(![a.span,a.cx].some(k=>b.locals.get(k)?.code!==k),"shadowed receiver or span");
  const rep=statements.shift()??[],end=top(rep,"{"),loop=new MethodSyntax(rep.slice(end));
  requireShape(rep.slice(0,end),"for @param in @second.sig.decl.inputs.iter_mut()",a);
  requireShape(loop.group("{"),"*@param.pat=@cx.pat_wild(@param.pat.span);",a);
  requireShape(loop.rest(),`let @ts=vec![TokenTree::Token(Token::new(TokenKind::Ident(sym::@arg,IdentKind::Normal),@span),Spacing::Joint,)]`,a);
  take("let @args=ast::DelimArgs{dspan:DelimSpan::from_single(@span),delim:Delimiter::Parenthesis,tokens:TokenStream::from_iter(@ts),}");
  take("let @attrItem=ast::AttrItem{unsafety:ast::Safety::Default,path:ast::Path::from_ident(Ident::with_dummy_span(sym::@name)),args:ast::AttrArgs::Delimited(@args),span:DUMMY_SP,}");
  take("let @normalItem=Box::new(ast::NormalAttr{item:@attrItem,tokens:None})");
  take("let @newId=@cx.sess.psess.attr_id_generator.mk_attr_id()");
  take("let @extra=@outer(&@normalItem,@newId,@span)");
  const right=wrap(statements.shift()??[],a,false);
  take("if @test(@cx){vec![@left]}else{vec![@right]}");
  need(!statements.length&&body.at(-1)!==";","function result");
  for(const id of [a.abi,a.key,a.arg,a.name])symbol(state,id);
  distinct([...names,a.test,a.extract,a.outer,a.entry,a.cx,a.sp,a.meta,a.item,a.dcx,a.vis,a.sig,a.ident,a.generics,a.body,a.span,a.first,a.ext,
    a.marker,a.attr,a.left,a.second,a.param,a.ts,a.args,a.attrItem,a.normalItem,a.newId,a.extra,a.right,"extracted",
    ...[...b.emitted].filter(k=>![a.cx,a.span,a.body].includes(k))]);
  return [substitute(`export function @entry(
    @cx: ExtCtxt,
    @sp: Span,
    @meta: ast.MetaItem,
    @item: Annotatable.Input,
): Vec<Annotatable> {
    let @dcx = @cx.sess.dcx();

    let extracted = @extract(@item);
    if (extracted === None) {
        @dcx.emit_err(diagnostics.@diag({ span: @item.span() }));
        return [@item];
    }
    let {vis: @vis, sig: @sig, ident: @ident, generics: @generics, body: @body} = extracted;

    let @span = @cx.with_def_site_ctxt(@sp);

    let @first = @cx.item_fn(@sig.clone(), @ident, @generics.clone(), @body);
    let @ext = ast.Extern.from_abi(
        Some({
            symbol: sym.@abi,
            suffix: None,
            symbol_unescaped: sym.@abi,
            style: ast.StrStyle.Cooked,
            span,
        }),
        span,
    );
    @first.sig.header.ext = @ext;
    @first.sig.header.safety = ast.Safety.Unsafe(span);

    let @marker = ast.NormalAttr.from_ident(Ident.new(sym.@key, DUMMY_SP));
    let @attr = @outer(
        @marker,
        @cx.sess.psess.attr_id_generator.mk_attr_id(),
        span,
    );`,a),"    "+left,...lets.map(line=>"    "+line),substitute(`
    let @second = @cx.item_fn(@sig, @ident, @generics, Some(${local}));
    for (let @param of @second.sig.decl.inputs) {
        @param.pat = @cx.pat_wild(@param.pat.span);
    }

    let @ts = TokenVec.of(TokenTree.Token(
        Token.new(new TokenPair(TokenKind.Ident, sym.@arg, IdentKind.Normal), span),
        Spacing.Joint,
    ));
    let @args = new ast.DelimArgs(DelimSpan.from_single(span), Delimiter.Parenthesis, TokenStream.new(@ts));
    let @attrItem: ast.AttrItem = {
        unsafety: ast.Safety.Default,
        path: ast.Path.from_ident(Ident.new(sym.@name, DUMMY_SP)),
        args: ast.AttrArgs.Delimited(@args),
        span: DUMMY_SP,
    };
    let @normalItem: ast.NormalAttr = { item: @attrItem, tokens: None };
    let @newId = @cx.sess.psess.attr_id_generator.mk_attr_id();
    let @extra = @outer(@normalItem, @newId, span);`,a),"    "+right,
    substitute(`
    return @test(@cx) ? [@left] : [@right];
}`,a)].join("\n");
}
export function functionExpansion(input:Row,ctx:RecordIndex){
  const r=sections(input),a:Capture=Object.create(null);
  requireShape(r.imports,`use rustc_ast::ast;use rustc_ast::token::{Delimiter,IdentKind,Token,TokenKind};
    use rustc_ast::tokenstream::{DelimSpan,Spacing,TokenStream,TokenTree};
    use rustc_expand::base::{Annotatable,ExtCtxt};use rustc_session::config::Offload;
    use rustc_span::{DUMMY_SP,Ident,Span,sym};use thin_vec::thin_vec;use crate::diagnostics;`,a);
  need(r.items.length===4,"split function builders");
  const state=functionInputs(ctx.scope,names);
  const methods=[testFlag(r.items[0].body,a),outer(r.items[1].body,a),extract(r.items[2].body,a),split(r.items[3].body,a,state)];
  const api=functionImports(ctx,state,a.diag);
  return [...r.header,'import { '+names.join(", ")+' } from '+JSON.stringify(api)+';',
    ...r.items.flatMap((item,i)=>["",...item.docs,...item.comments,methods[i]]),...r.footer,""].join("\n");
}

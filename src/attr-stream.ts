// Translate attribute proc macros that splice a token tree at a function
// boundary. The input stream is immutable and the callback runs only after
// validation, before the first where clause or the final block.
import {definition,distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {formatted} from "./attr-template";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";
import {substitute} from "./visitor-walker";

function inputs(ctx:RecordIndex,row:Row){
  const d:Directives={uses:[],modules:[]},s=ctx.scope;
  for(let i=0;i<row.length;)i=readDirective(row,i,d);
  const paths=new Set(["rustc_ast::token","rustc_errors::ErrorGuaranteed","rustc_span::Span",
    ...["DelimSpacing","DelimSpan","Spacing","TokenStream","TokenTree"].map(k=>"rustc_ast::tokenstream::"+k),
    ...["AttrProcMacro","ExtCtxt"].map(k=>"rustc_expand::base::"+k),
    ...["Ident","Symbol","kw"].map(k=>"rustc_span::symbol::"+k)]);
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&paths.delete(u.path.join("::")),"attribute stream import");
  need(!paths.size&&!d.modules.length,"attribute stream imports");
  const base=definition(s,"ExtCtxt","struct","rustc_expand::base");
  definition(s,"AttrProcMacro","trait",base.id);
  definition(s,"ErrorGuaranteed","struct","rustc_span");
  definition(s,"Span","struct","rustc_span::span_encoding");
  const syms=definition(s,"Ident","struct","rustc_span::symbol");
  definition(s,"Symbol","struct",syms.id);
  definition(s,"kw","mod",syms.id);
  const token=definition(s,"token::Token","struct","rustc_ast::token"),stream=definition(s,"TokenStream","struct","rustc_ast::tokenstream");
  definition(s,"token::Delimiter","enum",token.id);
  for(const k of ["DelimSpan","DelimSpacing"])definition(s,k,"struct",stream.id);
  for(const k of ["TokenTree","Spacing"])definition(s,k,"enum",stream.id);
  signature(stream,"Token(Token,Spacing),");
  signature(stream,"Delimited(DelimSpan,DelimSpacing,Delimiter,TokenStream),");
  signature(stream,"pub fn new(tts:Vec<TokenTree>)->TokenStream");
  signature(stream,"pub fn iter(&self)->TokenStreamIter<'_>");
  signature(stream,"pub fn is_empty(&self)->bool");
  signature(stream,"pub fn peek(&self)->Option<&'t TokenTree>");
  signature(stream,"fn next(&mut self)->Option<&'t TokenTree>");
  signature(stream,"pub fn new(open:Spacing,close:Spacing)->DelimSpacing");
  signature(stream,"pub fn from_single(sp:Span)->Self");
  signature(token,"pub fn from_ast_ident(ident:sp::Ident)->Self");
  signature(token,"pub fn is_ident_named(&self,name:Symbol)->bool");
  signature(syms,"pub fn new(name:Symbol,span:Span)->Ident");
  signature(base,"pub trait AttrProcMacro{fn expand<'cx>(&self,ecx:&'cx mut ExtCtxt<'_>,span:Span,annotation:TokenStream,annotated:TokenStream,)->Result<TokenStream,ErrorGuaranteed>;");
  signature(base,"pub fn with_def_site_ctxt(&self,span:Span)->Span");
  signature(base,"pub sess:&'a Session,");
  const sess=base.find(["Session"])?.owner;
  signature(sess,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
  signature(sess?.find(["DiagCtxtHandle"])?.owner,"pub fn span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->ErrorGuaranteed");
  need(["Some","Ok","Err","Result","FnOnce","Vec","Clone","vec","format","matches"].every(k=>s.prelude(k))&&
    ["vec","format","matches"].every(k=>!s.macro([k])),"proc macro prelude");
  return ctx.provide(s,"imports",[
    'import type { TokenStream, ErrorGuaranteed, Span } from "@rc2ts/expand";',
    'import type { Result } from "@rc2ts/compat";',
    'export { expansionOk as Ok, expansionErr as Err, tokens as token, DelimSpacing, DelimSpan, Spacing, TokenStream, StreamTree as TokenTree, type ErrorGuaranteed, type Span, Ident, kw, TokenVec as Vec, Quad, Pair } from "@rc2ts/expand";',
    'export { type Result, type Symbol, None } from "@rc2ts/compat";',
    'export interface ExtCtxt {',
    '    sess: { dcx(): { span_err(span: Span, message: string): ErrorGuaranteed } };',
    '    with_def_site_ctxt(span: Span): Span;',
    '}',
    'export interface AttrProcMacro {',
    '    expand(ecx: ExtCtxt, span: Span, annotation: TokenStream, annotated: TokenStream): Result<TokenStream, ErrorGuaranteed>;',
    '}',""
  ].join("\n"));
}
function keyword(s:RecordScope,id:string){
  const k=s.find(["kw",id]);
  need(k?.symbolValue!==undefined&&k.owner.id==="rustc_span::symbol::kw_generated","keyword "+id);
}
function wrapper(s:RecordScope,row:Row,owners:Set<string>,entry:string){
  const a:Capture={entry};
  requireShape(row,`impl AttrProcMacro for @owner{
    fn expand<'cx>(&self,@cx:&'cx mut ExtCtxt<'_>,@span:Span,@arg:TokenStream,@stream:TokenStream,)->Result<TokenStream,ErrorGuaranteed>{
      @entry(@cx,@span,@arg,@stream,kw::@key)
    }
  }`,a);
  need(owners.delete(a.owner),"declared proc macro");
  distinct([a.cx,a.span,a.arg,a.stream,a.entry,"kw"]);
  keyword(s,a.key);
  return {owner:a.owner,code:substitute(`export class @owner implements AttrProcMacro {
    expand(@cx: ExtCtxt, @span: Span, @arg: TokenStream, @stream: TokenStream): Result<TokenStream, ErrorGuaranteed> {
        return @entry(@cx, @span, @arg, @stream, kw.@key);
    }
}`,a)};
}
function literals(row:Row){
  const texts:Row=[];
  return {texts,row:row.map(token=>{
    const t=stringToken(token);if(t===undefined)return token;
    texts.push(t);return '"$'+(texts.length-1)+'"';
  })};
}
function scan(s:RecordScope,tokens:Row,scan:string){
  const a:Capture={scan},{texts,row}=literals(tokens);
  const error=(n:number)=>'return Err(@cx.sess.dcx().span_err(@sp,"$'+n+'"'+(n?",":"")+'));';
  requireShape(row,`fn @scan(@cx:&mut ExtCtxt<'_>,@sp:Span,@stream:TokenStream,@inject:impl FnOnce(&mut Vec<TokenTree>)->Result<(),ErrorGuaranteed>,)->Result<TokenStream,ErrorGuaranteed>{
    let mut @out=vec![];
    let mut @cursor=@stream.iter();
    let @test=|@tt:&TokenTree,@sym:Symbol|{
      if let TokenTree::Token(@token,_)=@tt{@token.is_ident_named(@sym)}else{false}
    };
    if @cursor.find(|@tt|{@out.push((*@tt).clone());@test(@tt,kw::@first)}).is_none(){${error(0)}}
    if @out.iter().any(|@tt|@test(@tt,kw::@left)||@test(@tt,kw::@right)){${error(1)}}
    let @next=loop{
      let Some(@tt)=@cursor.next()else{${error(2)}};
      if @cursor.peek().is_none(){
        if let TokenTree::Delimited(_,_,token::Delimiter::@body,_)=@tt{break @tt;}else{${error(3)}}
      }
      if @test(@tt,kw::@boundary){break @tt;}
      @out.push(@tt.clone());
    };
    @inject(&mut @out)?;
    @out.push(@next.clone());
    while let Some(@tt)=@cursor.next(){
      @out.push(@tt.clone());
      if @cursor.peek().is_none()&&!matches!(@tt,TokenTree::Delimited(_,_,token::Delimiter::@body,_)){${error(4)}}
    }
    Ok(TokenStream::new(@out))
  }`,a);
  for(const k of [a.first,a.left,a.right,a.boundary])keyword(s,k);
  need(s.variant(["token","Delimiter",a.body])?.name==="Delimiter"&&["Brace","Bracket","Parenthesis"].includes(a.body),"body delimiter");
  distinct([a.cx,a.sp,a.stream,a.inject,a.out,a.cursor,a.test,a.tt,a.next,"iter","result","kw","token"]);
  const diagnostic=(i:number)=>"return Err(@cx.sess.dcx().span_err(@sp, "+JSON.stringify(texts[i]).replaceAll("@","\\x40")+"));";
  return substitute(`function @scan(@cx: ExtCtxt, @sp: Span, @stream: TokenStream, @inject: (trees: Vec<TokenTree>) => Result<void, ErrorGuaranteed>): Result<TokenStream, ErrorGuaranteed> {
    let @out = Vec.new<TokenTree>();
    let @cursor = @stream.iter();
    let @test = (@tt: TokenTree, @sym: Symbol) => {
        if (@tt instanceof Pair) return @tt.first.is_ident_named(@sym);
        return false;
    };
    while (true) {
        let @tt = @cursor.next();
        if (!@tt) ${diagnostic(0)}
        @out.push(@tt.clone());
        if (@test(@tt, kw.@first)) break;
    }
    let iter = @out.iter();
    while (true) {
        let @tt = iter.next();
        if (!@tt) break;
        if (@test(@tt, kw.@left) || @test(@tt, kw.@right)) {
            ${diagnostic(1)}
        }
    }
    let @next: TokenTree;
    while (true) {
        let @tt = @cursor.next();
        if (!@tt) ${diagnostic(2)}
        if (@cursor.peek() === None) {
            if (@tt instanceof Quad && @tt.delim === token.Delimiter.@body) {
                @next = @tt;
                break;
            } else {
                ${diagnostic(3)}
            }
        }
        if (@test(@tt, kw.@boundary)) {
            @next = @tt;
            break;
        }
        @out.push(@tt.clone());
    }
    let result = @inject(@out);
    if (!result.ok) return Err(result.error);
    @out.push(@next.clone());
    while (true) {
        let @tt = @cursor.next();
        if (!@tt) break;
        @out.push(@tt.clone());
        if (@cursor.peek() === None && !(@tt instanceof Quad && @tt.delim === token.Delimiter.@body)) {
            ${diagnostic(4)}
        }
    }
    return Ok(TokenStream.new(@out));
}`,a);
}

function inject(s:RecordScope,tokens:Row){
  const a:Capture={},texts=literals(tokens),row=texts.row;
  requireShape(row,`fn @entry(@cx:&mut ExtCtxt<'_>,@sp:Span,@arg:TokenStream,@stream:TokenStream,@key:rustc_span::Symbol,)->Result<TokenStream,ErrorGuaranteed>{
    if @arg.is_empty(){
      let (@name,@example)=if @key==kw::@first{("$0","$1")}else{("$2","$3")};
      @cx.sess.dcx().span_err(@sp,format!("$4"),);
      return Ok(@stream);
    }
    let @feature=@cx.with_def_site_ctxt(@sp);
    @scan(@cx,@sp,@stream,|@out|{
      @out.push(TokenTree::Token(token::Token::from_ast_ident(Ident::new(@key,@feature)),Spacing::@join,));
      @out.push(TokenTree::Delimited(DelimSpan::from_single(@sp),DelimSpacing::new(Spacing::@open,Spacing::@close),token::Delimiter::@delim,@arg,));
      Ok(())
    })
  }`,a);
  keyword(s,a.first);
  for(const k of [a.join,a.open,a.close])need(s.variant(["Spacing",k])?.name==="Spacing"&&["Alone","Joint","JointHidden"].includes(k),"delimiter spacing");
  need(s.variant(["token","Delimiter",a.delim])?.name==="Delimiter"&&["Brace","Bracket","Parenthesis"].includes(a.delim),"injected delimiter");
  distinct([a.cx,a.sp,a.arg,a.stream,a.key,a.name,a.example,a.out,a.feature,a.scan,"kw","token"]);
  const msg=formatted(tokens[row.indexOf('"$4"')],[a.name,a.example]);
  const code=substitute(`function @entry(@cx: ExtCtxt, @sp: Span, @arg: TokenStream, @stream: TokenStream, @key: Symbol): Result<TokenStream, ErrorGuaranteed> {
    if (@arg.is_empty()) {
        let [@name, @example] = @key === kw.@first ? [$0, $1] : [$2, $3];
        @cx.sess.dcx().span_err(@sp, $4);
        return Ok(@stream);
    }
    let @feature = @cx.with_def_site_ctxt(@sp);
    return @scan(@cx, @sp, @stream, @out => {
        @out.push(TokenTree.Token(
            token.Token.from_ast_ident(Ident.new(@key, @feature)),
            Spacing.@join,
        ));
        @out.push(TokenTree.Delimited(
            DelimSpan.from_single(@sp),
            DelimSpacing.new(Spacing.@open, Spacing.@close),
            token.Delimiter.@delim,
            @arg,
        ));
        return Ok(undefined);
    });
}`,a).replace(/\$(\d)/g,(_,n)=>n==="4"?msg:JSON.stringify(texts.texts[Number(n)]));
  return {code,entry:a.entry,scan:a.scan};
}

export function streamExpansion(input:Row,ctx:RecordIndex){
  const r=sections(input),s=ctx.scope;
  const imports=inputs(ctx,r.imports),owners=new Set<string>(),names:Row=[],docs=new Map<string,Row>();
  const all=r.items.map(item=>item.body);
  const methods=all.filter(t=>t[0]==="fn");
  need(methods.length===2,"stream expansion functions");
  const insert=inject(s,methods[1]),walk=scan(s,methods[0],insert.scan);
  for(const item of r.items){
    const a:Capture={};
    if(!shape(item.body,"pub(crate) struct @owner;",a))continue;
    need(!owners.has(a.owner),"duplicate modifier");
    owners.add(a.owner);names.push(a.owner);
    docs.set(a.owner,[...item.docs,...item.comments]);
  }
  need(names.length,"stream modifiers");
  const bindings=["token","DelimSpacing","DelimSpan","Spacing","TokenStream","TokenTree","ErrorGuaranteed",
    "AttrProcMacro","ExtCtxt","Span","Ident","Symbol","kw","Result","Vec","Err","Ok","Quad","Pair","None"];
  distinct([...bindings,...names,insert.entry,insert.scan]);
  const lines=[...r.header,'import { '+bindings.join(", ")+' } from '+JSON.stringify(imports)+';'];
  for(const item of r.items){
    if(shape(item.body,"pub(crate) struct @owner;"))continue;
    const notes=[...item.docs,...item.comments];
    if(item.body[0]==="impl"){
      const method=wrapper(s,item.body,owners,insert.entry);
      lines.push("",...docs.get(method.owner)!,...notes,method.code);
    }else{
      need(item.body[0]==="fn","unsupported stream expansion item");
      lines.push("",...notes,item.body===methods[1]?insert.code:walk);
    }
  }
  need(!owners.size,"missing modifier implementation");
  return [...lines,...r.footer,""].join("\n");
}

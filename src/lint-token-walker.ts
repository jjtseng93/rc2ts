// Recursive token-tree visitors share the parser's Pair/Quad and token
// layouts. Local flags reset on each recursive invocation, not each token.
import {multispan} from "./diagnostic-state";
import {binding} from "./flow-bindings";
import {type Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);

function verify(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,ast=s.find(["rustc_ast",a.expr]),cx=s.find(["crate",a.context]);
  const tok=binding(s,"Token","struct").owner,stream=binding(s,"TokenStream","struct").owner;
  need(ast?.name==="MacroDef"&&cx?.name==="EarlyContext"&&ast.owner.find(["TokenStream"])?.owner===stream&&
    binding(s,"TokenTree","enum").owner===stream&&binding(s,"TokenKind","enum").owner===tok&&
    stream.find(["Token"])?.owner===tok,"visitor token sources");
  signature(ast.owner,"pub struct MacroDef{pub body:Box<DelimArgs>,");
  signature(ast.owner,"pub struct DelimArgs{pub dspan:DelimSpan,pub delim:Delimiter,pub tokens:TokenStream,");
  signature(cx.owner,"pub builder:LintLevelsBuilder<'a,crate::levels::TopDown>,");
  const levels=binding(cx.owner,"LintLevelsBuilder","struct").owner;
  signature(levels,"pub fn emit_span_lint(&self,lint:&'static Lint,span:MultiSpan,decorator:impl for<'a> Diagnostic<'a>,)");
  signature(stream,"pub enum TokenTree{Token(Token,Spacing),Delimited(DelimSpan,DelimSpacing,Delimiter,TokenStream),}");
  signature(stream,"pub fn iter(&self)->TokenStreamIter<'_>");
  signature(tok,"pub struct Token{pub kind:TokenKind,pub span:Span,}");
  signature(tok,"Ident(Symbol,IdentKind),");
  signature(tok,"NtIdent(sp::Ident,IdentKind),");
  const span=binding(tok,"Span","struct").owner;
  const root=span.find(["crate","BytePos"])?.owner;
  need(root&&root.find(["Span"])?.owner===span,"missing Span re-export");
  signature(root,"pub fn edition(self)->edition::Edition");
  const labels=binding(levels,"MultiSpan","struct").owner;
  need(binding(labels,"Span","struct").owner===span,"inconsistent span source");
  const edition=binding(s,"Edition","enum");
  need(s.variant(["Edition",a.editionKey])?.owner===edition.owner,"missing edition");
  const diag=binding(s,a.diag,"struct"),d=diag.owner.source().items.get(a.diag)!;
  const fields=recordFields(d.row.slice(d.start+3,-1),attr=>attr[0]==="suggestion");
  need(d.attrs.some(r=>shape(r,"derive(Diagnostic)"))&&s.accessible(diag.owner,d.vis)&&
    fields.size===1&&shape(fields.get(a.field)?.type??[],"Span")&&fields.get(a.field)?.vis==="pub"&&
    binding(diag.owner,"Span","struct").owner===span,"unverified diagnostic");
  const symbol=s.find(["sym",a.symbol])?.symbolValue;
  need(symbol!==undefined,"unknown symbol");
  return {symbol,labels,root};
}

// Named tracing captures are part of the event. Optional calls keep
// expressions lazy, including the edition lookup on the token's span.
function trace(s:RecordScope,c:MethodSyntax,flags:Set<string>,arg?:string,rust=arg){
  c.need("debug","!");
  const args=c.group("(");c.need(";");verifyEvent(s,"debug",args);
  const text=stringToken(args[0]);
  need(text!==undefined&&args[1]===(arg?",":undefined)&&(text.match(/\{:\?\}/g)?.length??0)===(arg?1:0),"trace message");
  if(rust)requireShape(args.slice(2),rust,{});
  const values=arg?[arg]:[];
  for(const match of text.matchAll(/\{(\w+)\}/g)){
    need(flags.has(match[1]),"unknown debug capture");
    values.push(match[1]);
  }
  return "debug("+quote(text)+")?.("+values.join(", ")+");";
}

function flagCondition(c:MethodSyntax,flags:Set<string>){
  const conditions:Row=[];
  do{
    const id=c.take();
    need(flags.has(id),"unbound flag");
    conditions.push(id);
  }while(c.accept("&&"));
  return conditions.join(" && ");
}

function tokenCases(c:MethodSyntax,flags:Set<string>,a:Capture){
  const seen=new Set<string>(),lines:Row=[];
  while(!c.accept("_","=>","{","}")){
    const tags:Row=[];
    do{
      c.need("TokenKind","::");const tag=typeName(c.take());
      need(!seen.has(tag),"duplicate token match");
      seen.add(tag);tags.push(tag);
      if(c.accept("(")){need(["Ident","NtIdent"].includes(tag),"unsupported payload");c.need("..",")");}
      else need(["Dollar","Colon"].includes(tag),"unsupported token");
      lines.push("case TokenKind."+tag+":");
    }while(c.accept("|"));
    c.need("=>","{");
    const body:Row=[];
    const conditional=c.accept("if");
    while(conditional){
      const condition=flagCondition(c,flags);c.need("{");
      if(c.accept("self",".")){
        need(tags.every(t=>["Ident","NtIdent"].includes(t)),"non-identifier callback");
        requireShape([c.take()],"@inspect",a);
        c.need("(",a.cx,",",a.token,")",";","}","else","if");
        body.push("if ("+condition+") {",substitute("    this.@inspect(@cx, @token);",a),"} else");
      }else{
        body.push("if ("+condition+") {");break;
      }
    }
    const id=c.take();
    need(flags.has(id),"invalid flag assignment");c.need("=","true",";","continue",";","}");
    const next=id+" = true;\ncontinue;";
    if(conditional){c.need("}");body.push(indent(next),"}","break;");}
    else body.push(next);
    lines.push(indent(body.join("\n").replaceAll("} else\nif", "} else if")));
    c.accept(",");
  }
  c.done();
  return lines.join("\n");
}

type Pass={key:string;name:string;trait:string;helpers:Row;method:Row;docs:Row;def:string;notes:Row};
export function tokenWalker(ctx:RecordIndex,compat:string,publish:()=>string,uses:Use[],h:Pass,
  check:(fn:string,expr:string)=>void){
  const s=ctx.scope,a:Capture={key:h.key};
  requireShape(h.method,`fn @callback(&mut self,@cx:&crate::@context<'_>,@arg:&rustc_ast::@expr){
    self.@walk(@cx,&@arg.body.tokens);
  }`,a);
  check(a.callback,a.expr);
  const m=new MethodSyntax(h.helpers);
  m.need("fn",a.walk);
  requireShape(m.group("("),"&mut self,@cx:&crate::@context<'_>,@tokens:&TokenStream",a);
  const c=new MethodSyntax(m.group("{")),flags=new Set<string>(),init:Row=[];
  while(c.accept("let","mut")){
    const key=typeName(c.take());need(!flags.has(key),"shadowed flag");
    c.need("=","false",";");flags.add(key);init.push("let "+key+" = false;");
  }
  c.need("for");a.tt=typeName(c.take());c.need("in",a.tokens,".","iter","(",")","{");
  const event=trace(s,c,flags,a.tt);
  c.need("match",a.tt,"{","TokenTree","::","Token","(");a.token=typeName(c.take());
  c.need(",","_",")","=>","match",a.token,".","kind");
  const cases=tokenCases(new MethodSyntax(c.group("{")),flags,a);
  c.need(",","TokenTree","::","Delimited","(","..",",");a.tts=typeName(c.take());
  c.need(")","=>","self",".",a.walk,"(",a.cx,",",a.tts,")",",","}");
  const reset:Row=[];
  while(c.peek()!=="}"){
    const id=c.take();need(flags.has(id),"invalid reset");c.need("=","false",";");reset.push(id+" = false;");
  }
  c.need("}");c.done();
  m.need("fn",a.inspect);
  requireShape(m.group("("),"&mut self,@cx:&crate::@context<'_>,@token:&Token",a);
  const d=new MethodSyntax(m.group("{"));m.done();
  const inspect=trace(s,d,new Set(),a.token);
  d.need("let","TokenKind","::","Ident","(");a.sym=typeName(d.take());
  d.need(",","_",")","=",a.token,".","kind","else","{","return","}",";","let");
  a.edition=typeName(d.take());d.need("=","Edition","::");a.editionKey=typeName(d.take());d.need(";");
  const edition=trace(s,d,new Set(),"Span.edition("+a.token+".span)",a.token+".span.edition()");
  d.need("if",a.token,".","span",".","edition","(",")",">","=",a.edition,"{","return",";","}");
  d.need("if",a.sym,"!=","sym","::");a.symbol=typeName(d.take());d.need("{","return",";","}");
  const emit=trace(s,d,new Set());
  requireShape(d.rest(),"@cx.builder.emit_span_lint(&@key,@token.span.into(),@diag{@field:@token.span},);",a);
  const {symbol,labels,root}=verify(ctx,a);
  const names=new Set(["Token","TokenKind","TokenStream","TokenTree","declare_lint","declare_lint_pass","Edition","sym","debug",h.trait,a.diag]);
  need(names.size===uses.length&&uses.every(u=>names.has(u.local)),"invalid imports");
  const id=a.sym==="sym"?"name":a.sym;
  const locals=[a.cx,a.tokens,a.tt,a.token,id,a.edition,"iter",...flags];
  need(new Set(locals).size===locals.length&&locals.every(k=>!names.has(k)&&!["Span","tag","record","MultiSpan",h.key].includes(k))&&
    new Set([a.callback,a.walk,a.inspect]).size===3,"colliding binding");
  // Preserve the rustc_span re-export for concrete parser spans. Other
  // diagnostics use the opaque type contract and share the same converter.
  const spec=ctx.provide(root,"lexer",'export { Span } from "@rc2ts/lexer";\n');
  const lint=publish(),spans=multispan(ctx,labels,spec,"labels.Token");
  const inputs=ctx.provide(s,"imports",[
    'import type { TokenStream, Span } from "@rc2ts/lexer";',
    'import type { Lint } from '+quote(lint)+';',
    'import type { MultiSpan } from '+quote(spans)+';',
    'export { MultiSpan } from '+quote(spans)+';',
    'export { Lint, Level, Edition, edition_semantics_change } from '+quote(lint)+';',
    'export { Token, TokenKind, TokenStream, Span, tag } from "@rc2ts/lexer";',
    'import { Pair } from "@rc2ts/lexer";',
    'export const TokenTree = { Token: Pair };',
    'export { declare_lint_pass, record, Some, $freeze } from '+quote(compat)+';',
    'export { debug } from "@rc2ts/linked";',
    'export const sym = { '+a.symbol+': '+quote(symbol)+' };',
    'export interface '+a.diag+' { '+a.field+': Span }',
    'export namespace crate {',
    '    export interface '+a.context+' { builder: { emit_span_lint(l: Lint, s: MultiSpan, d: '+a.diag+'): void } }',
    '}',
    'export namespace rustc_ast { export interface '+a.expr+' { body: { tokens: TokenStream } } }',
    'export interface '+h.trait+' { '+a.callback+'(cx: crate.'+a.context+', mc: rustc_ast.'+a.expr+'): void }',''
  ].join("\n"));
  const imports=["Token","TokenKind","TokenStream","TokenTree","declare_lint_pass","Lint","Level","Edition","sym","debug",h.trait,a.diag,
    "crate","rustc_ast","record","MultiSpan","$freeze","Some","edition_semantics_change","Span","tag"];
  return [
    'import { '+imports.join(", ")+' } from '+quote(inputs)+';',"",...h.docs,h.def,"",...h.notes,
    'export class '+h.name+' extends declare_lint_pass<Lint> implements '+h.trait+' {',
    '    constructor() { super('+quote(h.name)+', ['+h.key+']); }',
    substitute('    @walk(@cx: crate.@context, @tokens: TokenStream) {',a),
    indent(indent(init.join("\n"))),
    substitute('        let iter = @tokens.iter(), @tt;\n        while (@tt = iter.next()) {',a),
    '            '+event,
    substitute('            if (@tt instanceof TokenTree.Token) {\n                let @token = @tt.first;\n                switch (tag(@token.kind)) {',a),
    indent(indent(indent(indent(indent(cases))))),
    '                }',
    substitute('            } else this.@walk(@cx, @tt.tts);',a),
    indent(indent(indent(reset.join("\n")))),
    '        }','    }',
    substitute('    @inspect(@cx: crate.@context, @token: Token) {',a),
    '        '+inspect,
    substitute('        if (typeof @token.kind === "number" || @token.kind.tag !== TokenKind.Ident) return;',a),
    substitute('        let '+id+' = @token.kind.first;\n        let @edition = Edition.@editionKey;',a),
    '        '+edition,
    substitute('        if (Span.edition(@token.span) >= @edition) return;\n        if ('+id+' !== sym.@symbol) return;',a),
    '        '+emit,
    substitute('        @cx.builder.emit_span_lint(@key, MultiSpan.from(@token.span), record<@diag>({ @field: @token.span }));',a),
    '    }',
    substitute('    @callback(@cx: crate.@context, @arg: rustc_ast.@expr) {\n        this.@walk(@cx, @arg.body.tokens);',a),
    '    }','}',""
  ].join("\n");
}

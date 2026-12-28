import {Expr2024} from "../output/rustc_lint/src/macro_expr_fragment_specifier_2024_migration";
import {Edition,TokenKind,TokenStream,type Lint,type MultiSpan,type MacroExprFragment2024,type Span} from "../output/rustc_lint/src/macro_expr_fragment_specifier_2024_migration.imports";
import {TokenTree,Spacing,DelimSpan,DelimSpacing} from "../output/rustc_ast/src/tokenstream.partial";
import {Delimiter,IdentKind} from "../output/rustc_ast/src/token.partial";
import {TokenPair} from "../src/token-compat";
import {Vec} from "../src/stream";
import {captureDebug} from "../src/linked";
function pattern(ed:Edition,name:string){
 const sp:Span={lo:5,hi:9,edition:ed};
 const v=Vec.new<TokenTree>();
 v.push(TokenTree.token_alone(TokenKind.Dollar,sp));
 v.push(TokenTree.token_alone(new TokenPair(TokenKind.Ident,"🐱",IdentKind.Normal),sp));
 v.push(TokenTree.token_alone(TokenKind.Colon,sp));
 v.push(TokenTree.token_alone(new TokenPair(TokenKind.Ident,name,IdentKind.Normal),sp));
 return TokenStream.new(v)
}
class Builder{
 builder=this;
 emit_span_lint(l:Lint,s:MultiSpan,d:MacroExprFragment2024){
  console.log(l.name,s.primary_spans[0]===d.suggestion,d.suggestion.edition)
 }
}
const cx=new Builder(),pass=new Expr2024(),events:{pattern:string;args:unknown[]}[]=[];
const v=Vec.new<TokenTree>();
v.push(TokenTree.Delimited(DelimSpan.dummy(),DelimSpacing.new(Spacing.Alone,Spacing.Alone),Delimiter.Parenthesis,pattern(Edition.Edition2018,"expr")));
captureDebug(events);
pass.check_mac_def(cx,{body:{tokens:TokenStream.new(v)}});
pass.check_mac_def(cx,{body:{tokens:pattern(Edition.Edition2024,"expr")}});
pass.check_mac_def(cx,{body:{tokens:pattern(Edition.Edition2021,"expr_2021")}});
captureDebug();
console.log(events.length);

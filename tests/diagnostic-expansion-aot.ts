import {expand_log_syntax} from "../output/rustc_builtin_macros/src/log_syntax";
import {expand_compile_error} from "../output/rustc_builtin_macros/src/compile_error";
import type {ExtCtxt as DiagnosticContext,Parse} from "../output/rustc_builtin_macros/src/compile_error.api";
import {DummyResult} from "../output/rustc_expand/src/base.partial";
import {Pair,Quad} from "../src/stream";
import {TokenPair} from "../src/token-compat";
import {TokenKind} from "../output/rustc_ast/src/token.partial";
import {DelimSpan,TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib";
import {Session,CompilerInput} from "../src/interface";
import {ExtCtxt,ExpandResult} from "../src/expansion-runtime";
import {literal} from "../src/token-literal";
import {from_token_lit} from "../output/rustc_ast/src/util/literal.partial";

class Given{constructor(readonly Ok:{to_string():string}){}}
class Failed{constructor(readonly Err:SyntaxError){}}
function verify(v:boolean){if(!v)throw Error("macro contract");}
export function diagnostics(){
  const input='(印出 /* emoji 🦀 */ 訊息) ("錯誤👩‍💻\\n🦀") () (later)';
  const sess=new Session({input:CompilerInput.Str("input",input)});
  const lexer=new Lexer(sess.psess,0,0,input,Cursor.new(input,FrontmatterAllowed.Yes),null);
  const trees=lexer.lex_token_trees(false).tts.iter();
  function parse(){
    const tree=trees.next();
    if(!(tree instanceof Quad))throw Error("group");
    return {dspan:tree.first,tokens:tree.fourth};
  }
  const cx=new ExtCtxt(sess,{id:1,lint_node_id:19,is_trailing_mac:false});
  const args=parse();
  if(!(args.dspan instanceof DelimSpan))throw Error("delimiter");
  const span=args.dspan.entire();
  // The borrowed printer here handles only a sequence of identifiers.
  const printer={tts_to_string(tokens:TokenStream){
    verify(tokens===args.tokens);
    const words:string[]=[];
    for(let i=0;i<tokens.len();i++){
      const word=tokens.get(i);
      if(!(word instanceof Pair))throw Error("expected token");
      const k=word.first.kind;
      if(!(k instanceof TokenPair)||k.tag!==TokenKind.Ident)throw Error("expected identifier");
      words.push(k.first);
    }
    return words.join(" ");
  }};
  const printed=expand_log_syntax(cx,span,args.tokens,printer);
  if(!("Ready" in printed)||!(printed.Ready instanceof DummyResult))throw Error("missing log result");
  verify(printed.Ready.make_expr()?.kind.tag==="Tup"&&printed.Ready.make_items()?.length===0);
  const log:string[]=[];
  const diag:DiagnosticContext={
    current_expansion:cx.current_expansion,
    dcx(){return {span_err(sp,msg){verify(sp===span);log.push("emit "+msg);return SyntaxError(msg);}};},
    resolver:{mark_scope_with_compile_error(id){log.push("scope "+id);}}
  };
  const read:Parse=(ctx,sp,tokens,name)=>{
    verify(ctx===diag&&sp===span&&name==="compile_error!");
    const t=tokens.iter().next();
    if(!(t instanceof Pair))return ExpandResult.Ready(new Failed(SyntaxError("no tokens")));
    const value=literal(t.first.kind);
    if(value===null)return ExpandResult.Retry(undefined);
    const text=from_token_lit(value);
    if(text.tag!=="Str")throw Error("expected string");
    return ExpandResult.Ready(new Given({to_string(){log.push("text");return text.first;}}));
  };
  for(let i=0;i<3;i++){
    const entry=parse();
    const result=expand_compile_error(diag,span,entry.tokens,read);
    if("Retry" in result){verify(i===2);continue;}
    if(!(result.Ready instanceof DummyResult))throw Error("wrong dummy");
    verify(i<2&&result.Ready.make_expr()?.kind.tag==="Err"&&result.Ready.make_items()?.length===0);
  }
  verify(log.length===3&&log[2]==="scope 19");
  return log.join("|");
}
if(import.meta.main)console.log(diagnostics());

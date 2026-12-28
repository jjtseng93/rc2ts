import {MacEager,DummyResult,ParsedExpr,ParsedConstraints} from "../src/expansion-runtime";
import {expand as iter} from "../output/rustc_builtin_macros/src/iter";
import {expand as binder} from "../output/rustc_builtin_macros/src/test_binder_constraints";
import {Const,CoroutineMarker,CoroutineKind,Expr,ExprKind,FnRetTy,VisibilityKind,
  Closure,type TestBinderConstraints,type ItemKind,type Item,type AttrVec} from "../output/rustc_ast/src/ast.partial";
import {Movability} from "../output/rustc_ast_ir/src/lib.Movability.enum";
import {TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
import {Token,TokenKind} from "../output/rustc_ast/src/token.partial";
import {DUMMY_NODE_ID,functionItem} from "../src/ast";
import type {Span,PResult} from "../src/expansion-runtime";

class AstItem {
  readonly id=DUMMY_NODE_ID;
  readonly tokens=null;
  readonly vis;
  constructor(readonly span:Span,readonly attrs:AttrVec,readonly kind:ItemKind){this.vis={kind:VisibilityKind.Inherited,span};}
}
const start={lo:0,hi:23},input={lo:3,hi:16},tail={lo:17,hi:18};
const tts=TokenStream.default();
class InputError implements SyntaxError { readonly name="SyntaxError";constructor(readonly message:string){} }
class Events {
  trace="";
  error=new InputError("failed to parse 🦀");
  emit_err(){this.trace+="E";return this.error;}
}
class Parser {
  token:Token;
  readonly events=new Events();
  constructor(readonly empty=false,readonly extra=false,readonly bad=false,readonly plain=false,readonly duplicate=false){
    this.token=new Token(empty?TokenKind.Eof:TokenKind.Comma,input);
  }
  new_parser_from_tts(stream:TokenStream){
    if(stream!==tts)throw Error("stream forwarding");
    this.events.trace+="N";
    return this;
  }
  dcx(){return this;}
  emit_err(diag:{name:string;span:Span;message:string}){
      if(diag.name!=="test_binder_constraints!"||diag.message!==diag.name+" takes 1 argument")throw Error("formatted diagnostic");
      this.events.trace+=diag.span===start?"0":diag.span===tail?"+":"?";
    return this.events.error;
  }
  span_err(span:Span,message:string){
    if(span!==input)throw Error("diagnostic span");
    this.events.trace+=message.includes("only plain closures")?"D":message.includes("must be a closure")?"C":"?";
    return this.events.error;
  }
  unexpected(){
    this.events.trace+="U";
    return {ok:false as const,error:this.events};
  }
  parse_expr():PResult<Expr>{
    this.events.trace+="P";
    if(this.bad)return {ok:false,error:this.events};
    this.token=new Token(this.extra?TokenKind.Comma:TokenKind.Eof,tail);
    const body=new Expr(1,ExprKind.Tup([]),input,[],null);
    if(this.plain)return new ParsedExpr(body);
    const c=new Closure({tag:"NotPresent"},{tag:"Ref"},Const.No,
      this.duplicate?CoroutineMarker.new(CoroutineKind.Async,input):null,
      Movability.Movable,{inputs:[],output:FnRetTy.Default(input)},body,input,input);
    return new ParsedExpr(new Expr(2,ExprKind.Closure(c),input,[],null));
  }
  parse_test_binder_constraints():PResult<TestBinderConstraints>{
    this.events.trace+="P";
    if(this.bad||this.empty)return {ok:false,error:this.events};
    this.token=new Token(this.extra?TokenKind.Comma:TokenKind.Eof,tail);
    const where_clause={has_where_token:false,predicates:[],span:input};
    return new ParsedConstraints({generics:{params:[],where_clause,span:input},body:{span:input,items:[]}});
  }
  item(span:Span,attrs:AttrVec,kind:ItemKind):Item{
    this.events.trace+="I";
    return new AstItem(span,attrs,kind);
  }
}

function checkIter(p:Parser,expected:string,success:boolean){
  const result=iter(p,start,tts);
  if(p.events.trace!==expected||!("Ready" in result))throw Error(p.events.trace);
  const mac=result.Ready;
  if(!(mac instanceof MacEager)&&!(mac instanceof DummyResult))throw Error("macro result");
  const expr=mac instanceof MacEager?mac.expr:mac.make_expr();
  if(!(expr instanceof Expr))throw Error("no expression");
  if(success){
    if(expr.kind.tag!=="Closure"||expr.span!==input)throw Error("expected closure");
    if(!(expr.kind.closure instanceof Closure))throw Error("closure payload");
    const marker=expr.kind.closure.coroutine_marker;
    if(!(marker instanceof CoroutineMarker)||marker.kind!==CoroutineKind.Gen||marker.span!==start||
       marker.closure_id!==DUMMY_NODE_ID||marker.return_impl_trait_id!==DUMMY_NODE_ID)throw Error("marker");
  }else if(expr.kind.tag!=="Err"||expr.span!==start||expr.kind.data!==p.events.error)throw Error("error forwarding");
}
checkIter(new Parser(),"NP",true);
checkIter(new Parser(false,false,false,false,true),"NPD",true);
checkIter(new Parser(false,true,false,false,true),"NPDUE",false);
checkIter(new Parser(false,false,false,true),"NPCUE",false);
checkIter(new Parser(false,false,true),"NPE",false);

function checkItem(p:Parser,expected:string,ok:boolean){
  const result=binder(p,start,tts);
  if(p.events.trace!==expected||!("Ready" in result))throw Error(p.events.trace);
  const mac=result.Ready;
  if(!(mac instanceof MacEager)&&!(mac instanceof DummyResult))throw Error("item result");
  const values=mac instanceof MacEager?mac.items:mac.make_items();
  if(!values||values.length!==(ok?1:0))throw Error("item count");
  if(!ok)return;
  const first=values[0];if(!(first instanceof AstItem))throw Error();const kind=first.kind;
  if(first.attrs.length||first.span!==start||kind.tag!=="TestBinderConstraints"||kind.item.body.span!==input)
    throw Error("item forwarding");
  let failed=false;
  try{functionItem(kind);}catch(e){failed=e instanceof SyntaxError;}
  if(!failed)throw Error("non-function item");
}
checkItem(new Parser(),"NPI",true);
checkItem(new Parser(true),"N0PE",false);
checkItem(new Parser(false,true),"NP+I",true);
checkItem(new Parser(false,false,true),"NPE",false);

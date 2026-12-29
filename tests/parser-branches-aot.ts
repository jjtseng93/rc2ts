import {Parser} from "../output/rustc_parse/src/parser/cfg_select";
import {type ast,Base,Restrictions,UsePreAttrPos,type AttrWrapper} from "../output/rustc_parse/src/parser/cfg_select.api";
import {Trailing,ForceCollect} from "../output/rustc_parse/src/parser/mod.partial";
import {TokenStream,type TokenTree} from "../output/rustc_ast/src/tokenstream.partial";
import {source_str_to_stream} from "../output/rustc_parse/src/lib.partial";
import {type AttrVec,type Expr} from "../output/rustc_ast/src/ast.partial";
import {Token,TokenKind} from "../output/rustc_ast/src/token.partial";
import {ParseSess} from "../src/parse-compat";
import {Vec,Pair,Quad} from "../src/stream";
import {Bound} from "../src/expr";
function check(x:boolean){if(!x)throw Error("unexpected branch");}

// A consumer for expressions without outer attributes, token replacement
// or split operators. Capture the original trees rather than re-lexing.
class Captured implements ast.Expr {
  stream:TokenStream|null=null;
  kind;
  constructor(readonly expr:Expr){this.kind=expr.kind;}
  from_ast(){
    const stream=this.stream;
    if(!stream)throw Error("missing tokens");
    return stream;
  }
}
export class Branch extends Parser {
  parse_expr_res_after_attrs(r:Restrictions,attrs:AttrWrapper):{expression:Captured,parsed_something:boolean}{
    check(r===Restrictions.STMT_EXPR&&attrs.start_pos===null&&attrs.attrs.length===0);
    const {expr,parsed_something}=this.parse_expr_assoc_after_attrs(Bound.Unbounded,attrs.attrs);
    return {expression:new Captured(expr),parsed_something};
  }
  collect_tokens(pos:null,attrs:AttrWrapper,force:ForceCollect,
    parse:(p:Base,attrs:AttrVec)=>{value:ast.Expr,trailing:Trailing,use:UsePreAttrPos}){
    check(pos===null&&attrs.start_pos===null&&force===ForceCollect.Yes);
    const cursor=this.token_cursor.curr;
    const first=cursor.next_idx-1;
    const {value,trailing,use}=parse(this,attrs.attrs);
    check(trailing===Trailing.No&&use===UsePreAttrPos.No);
    if(!(value instanceof Captured))throw Error("expected expression");
    const trees=Vec.new<TokenTree>();
    const end=this.token.kind===TokenKind.Eof||this.token.kind===TokenKind.CloseBrace ? cursor.stream.len():cursor.next_idx-1;
    for(let i=first;i<end;i++){
      const tree=cursor.stream.get(i);
      if(!tree)throw Error("invalid position");
      trees.push(tree);
    }
    value.stream=TokenStream.new(trees);
    return value;
  }
}
export function parse(text:string){
  const s=new ParseSess();
  const stream=source_str_to_stream(s,"test.rs",text,null);
  return Branch.new(s,stream,null);
}
export function run(){
  const p=parse("{中文(\"🦀\")}, first + 2, 最後");
  const a=p.parse_cfg_select_branch_rhs();
  check(a.len()===2&&a.get(0) instanceof Pair&&a.get(1) instanceof Quad);
  const b=p.parse_cfg_select_branch_rhs();
  check(b.len()===3&&b.get(0) instanceof Pair&&b.get(2) instanceof Pair);
  const c=p.parse_cfg_select_branch_rhs();
  check(c.len()===1&&p.token.kind===TokenKind.Eof);
  const t=c.get(0);
  if(!(t instanceof Pair&&t.first instanceof Token))throw Error("missing identifier");
  return a.len()+" "+b.len()+" "+c.len()+" "+t.first.span.lo;
}
if(import.meta.main)console.log(run());

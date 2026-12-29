import {MacEager} from "../output/rustc_expand/src/base.partial";
// Match the original pair/quad representation. Group contents never count
// as a single keyword, even if their inner stream has exactly one token.
import {primary_span} from "./host-diagnostics";
import {Pair,Vec as StreamVec} from "./stream";
import type {TokenTree as Tree} from "../output/rustc_ast/src/tokenstream.partial";
import type {Span} from "./token-compat";
export type {Span};
export {TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
export {DummyResult,ExpandResult,ExtCtxt,MacEager,type MacroExpanderResult} from "../output/rustc_expand/src/base.partial";
export {kw,sym} from "../output/rustc_span/src/symbol.partial";
export type TokenTree=Tree;
export const TokenTree={
  asToken(tree:Tree|null){
    return tree instanceof Pair?{token:tree.first,spacing:tree.second}:null;
  },
};
export const diagnostics={primary_span};
export {Delimiter} from "../output/rustc_ast/src/token.partial";
export type {Expr,MacCall,Path} from "../output/rustc_ast/src/ast.partial";
export {Token,TokenKind as token} from "../output/rustc_ast/src/token.partial";
export {CoroutineKind,CoroutineMarker} from "../output/rustc_ast/src/ast.partial";
export type PResult<T>=import("./compat").Result<T,{emit_err():SyntaxError}>;
export {ItemKind,type Item,type TestBinderConstraints} from "../output/rustc_ast/src/ast.partial";
export {Some,None,Box} from "./compat";
export type AttrVec=import("../output/rustc_ast/src/ast.partial").AttrVec;
export const AttrVec={default():AttrVec{return [];}};
export const SmallVec={from_buf<T>(buf:T[]){return buf;}};

export function named(template:string){
  const [prefix,suffix,...rest]=template.split("{$name}");
  if(suffix===undefined||rest.length)throw SyntaxError("expected one named argument");
  return ({span,name}:{span:Span;name:string})=>({span,name,message:prefix+name+suffix});
}

// Reuse the upstream factory for an item-only MacEager record. Its other
// two fields take the same Option defaults as the explicit Rust literal.
export function makeEager(fields:Pick<MacEager,"expr"|"items"|"ty">){
  if(fields.expr!==null||fields.ty!==null||fields.items===null)throw TypeError("expected item result");
  return MacEager.items(fields.items);
}

// Distinct successful parser results keep Expr and TestBinderConstraints
// payloads separate in native analysis when both expanders share a context.
// Each remains structurally compatible with Result<T, Diag>.
export class ParsedExpr{
  readonly ok=true;
  constructor(readonly value:import("../output/rustc_ast/src/ast.partial").Expr){}
}
export class ParsedConstraints{
  readonly ok=true;
  constructor(readonly value:import("../output/rustc_ast/src/ast.partial").TestBinderConstraints){}
}
export {DUMMY_NODE_ID} from "./ast";
export type {Vec} from "./compat";
export {Pair};
export {Annotatable,type MetaItem,type AttrCtxt} from "./attr-input";

// Preserve the shared parser stream layout for attributes constructed by
// an expansion. StreamVec enforces the freeze when TokenStream.new shares it.
export {DelimSpan,DelimSpacing,Spacing,TokenTree as StreamTree} from "../output/rustc_ast/src/tokenstream.partial";
export {IdentKind} from "../output/rustc_ast/src/token.partial";
export {TokenPair,Ident} from "./token-compat";
export {Safety} from "../output/rustc_ast/src/ast.partial";
export function token_vec(trees:Tree[]){
  const values=StreamVec.new<Tree>();
  for(const t of trees)values.push(t);
  return values;
}
export {Vec as BorrowedVec,utf8_compare} from "./borrowed-vector";
export {AttrStyle} from "../output/rustc_ast/src/ast.partial";
export {identity} from "./collection-ordered";
export * as builder from "./attr-build-input";
export {Const,Extern,TyKind,type FnHeader,type Generics} from "../output/rustc_ast/src/ast.partial";
export {Mutability} from "./ast";
export {DUMMY_SP} from "./token-compat";
export {Quad,Vec as TokenVec,token as tokens} from "./stream";
export type {ErrorGuaranteed} from "./builtin";

// The lexer also returns Result, with unrelated scalar payloads. Keep
// expansion records distinct so native callers can read value and error
// without widening the lexer's own result layout.
import {OkValue,type Result} from "./compat";
class ExpansionError<E>{
  readonly ok=false;
  constructor(readonly error:E){}
}
export function expansionOk<T>(value:T):Result<T,never>{return new OkValue(value);}
export function expansionErr<E>(error:E):Result<never,E>{return new ExpansionError(error);}
export * as fnInput from "./attr-fn-input";
export {Annotatable as FnAnnotatable} from "./attr-fn-input";
export * as command from "./attribute-source";

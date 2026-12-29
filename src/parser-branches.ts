import type {RecordIndex,RecordScope} from "./record-index";
import type {Row} from "./item-syntax";
import {requireShape,shape} from "./record-repetitions";
import {sections,definition,distinct} from "./expansion-bridge";
import {localModule} from "./scalar-cursor";
import {signature,variantTags} from "./lint-handler";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";

function classifier(s:RecordScope){
  const owner=definition(s,"classify::expr_is_complete","fn","rustc_ast::util::classify");
  const source=`pub fn expr_is_complete(e: &ast::Expr) -> bool {
    matches!(
        e.kind,
        If(..)
            | Match(..)
            | Block(..)
            | While(..)
            | Loop(..)
            | ForLoop { .. }
            | TryBlock(..)
            | ConstBlock(..)
    )
}`;
  signature(owner,source);
  const code=`function expr_is_complete(e:ast.Expr):bool {
    return matches(e.kind, "If", "Match", "Block", "While", "Loop", "ForLoop", "TryBlock", "ConstBlock");
}`;
  checkSimilarity(owner.id+"::expr_is_complete",source,code);
  return code;
}
function empty(w:RecordScope){
  const source="pub(super) fn empty()->AttrWrapper{AttrWrapper{attrs:AttrVec::new(),start_pos:None}}";
  signature(w,source);
  const code="function empty():AttrWrapper{return {attrs:AttrVec.new(),start_pos:None};}";
  checkSimilarity(w.id+"::empty",source,code);
  return code;
}
function providers(ctx:RecordIndex){
  const s=ctx.scope;
  const p=definition(s,"Parser","struct","rustc_parse::parser");
  definition(s,"Restrictions","struct",p.id);
  definition(s,"ForceCollect","enum",p.id);
  definition(s,"Trailing","enum",p.id);
  const w=definition(s,"AttrWrapper","struct",p.id+"::attr_wrapper");
  definition(s,"UsePreAttrPos","enum",w.id);
  definition(s,"PResult","type","rustc_errors");
  const stream=definition(s,"TokenStream","struct","rustc_ast::tokenstream");
  definition(s,"TokenTree","enum",stream.id);
  const tok=definition(s,"token::Token","struct","rustc_ast::token");
  signature(tok,"pub use TokenKind::*;");
  signature(p,"pub fn parse_token_tree(&mut self)->TokenTree");
  signature(p,"pub fn eat(&mut self,exp:ExpTokenPair)->bool");
  signature(p,"pub fn expect(&mut self,exp:ExpTokenPair)->PResult<'a,Recovered>");
  signature(p,"const STMT_EXPR=1<<0;");
  signature(p,"pub enum ForceCollect{Yes,No,}");
  signature(p,"pub enum Trailing{No,Yes,}");
  signature(w,`pub(super) fn collect_tokens<R: HasTokens>(
        &mut self,
        pre_attr_pos: Option<CollectPos>,
        attrs: AttrWrapper,
        force_collect: ForceCollect,
        f: impl FnOnce(&mut Self, AttrVec) -> PResult<'a, (R, Trailing, UsePreAttrPos)>,
    ) -> PResult<'a, R>`);
  signature(p.child("expr"),`pub(super) fn parse_expr_res_after_attrs(&mut self,r: Restrictions,attrs:AttrWrapper,
    )->PResult<'a,(Box<Expr>,bool)>`);
  signature(stream,"pub fn from_ast(node:&(impl HasTokens+fmt::Debug))->TokenStream");
  const exp=p.child("token_type");
  need(exp&&s.macro(["exp"])?.owner.id===exp.id&&s.expand(["exp"],["Comma"])?.join("")==="exp!(@tok,Comma)",
    "parser token expectation");
  signature(exp,`(@tok,$tok:ident)=>{$crate::parser::token_type::ExpTokenPair{
    tok:rustc_ast::token::$tok,token_type:$crate::parser::token_type::TokenType::$tok
  }};`);
  need(s.prelude("Ok")&&s.prelude("None")&&s.prelude("unreachable")&&!s.macro(["unreachable"]),"parser prelude");
  ctx.provide(s,"api",`import * as branch from "@rc2ts/expand/parser";
import {type TokenStream as Stream} from "@rc2ts/expand";
export {token,None} from "@rc2ts/expand";
import {None} from "@rc2ts/expand";
export type TokenStream=Stream;
export type TokenTree=branch.TokenTree;
export const TokenTree=branch.TokenTree;
export type PResult<T>=branch.PResult<T>;
export const Ok=branch.Ok,exp=branch.exp;
export const ForceCollect=branch.ForceCollect,Trailing=branch.Trailing;
export enum Restrictions { STMT_EXPR=1<<0 }
${variantTags(w,"UsePreAttrPos")}
type AttrVec=branch.AttrVec;
const AttrVec={new():AttrVec{return [];}};
export interface AttrWrapper { attrs:AttrVec; start_pos:number|null }
${empty(w)}
export const AttrWrapper={empty};
type bool=boolean;
const matches=branch.matches;
export namespace ast {
    export interface Expr {
        readonly kind:{tag:string};
        from_ast():TokenStream;
    }
}
${classifier(s)}
export const classify={expr_is_complete};
export const TokenStream={from_ast(expr:ast.Expr){return expr.from_ast();}};
export class Collected {
    constructor(readonly value:ast.Expr,readonly trailing:branch.Trailing,readonly use:UsePreAttrPos){}
}
export function triple(e:ast.Expr,t:branch.Trailing,u:UsePreAttrPos){return new Collected(e,t,u);}
export abstract class Base extends branch.Parser {
    abstract parse_expr_res_after_attrs(r:Restrictions,attrs:AttrWrapper):{expression:ast.Expr,parsed_something:bool};
    abstract collect_tokens(pos:null,attrs:AttrWrapper,force:branch.ForceCollect,
        parse:(p:Base,attrs:AttrVec)=>Collected):ast.Expr;
}
`);
}
export function branchParser(input:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!input.includes("parse_token_tree")||!input.includes("parse_expr_res_after_attrs"))return;
  const {imports,items,header,footer}=sections(input);
  if(items.length!==1||!shape(imports,`use rustc_ast::token;
use rustc_ast::tokenstream::{TokenStream, TokenTree};
use rustc_ast::util::classify;
use rustc_errors::PResult;

use crate::exp;
use crate::parser::{AttrWrapper, ForceCollect, Parser, Restrictions, Trailing, UsePreAttrPos};`))return;
  const [item]=items,a:Record<string,string>={};
  requireShape(item.body,`impl<'a> Parser<'a> {
    pub fn @fn(&mut self) -> PResult<'a, TokenStream> {
        if self.token == token::OpenBrace {
            match self.parse_token_tree() {
                TokenTree::Token(..) => unreachable!("because the current token is a '{{'"),
                TokenTree::Delimited(.., @tts) => {
                    let _ = self.eat(exp!(Comma));
                    return Ok(@tts);
                }
            }
        }
        let @attrs = AttrWrapper::empty();
        let @expr = self.collect_tokens(
            None,
            AttrWrapper::empty(),
            ForceCollect::Yes,
            |@p, @_empty_attrs| {
                @p.parse_expr_res_after_attrs(Restrictions::STMT_EXPR, @attrs)
                    .map(|(@expr, _)| (@expr, Trailing::No, UsePreAttrPos::No))
            },
        )?;
        if !classify::expr_is_complete(&@expr)
            && self.token != token::CloseBrace
            && self.token != token::Eof
        {
            self.expect(exp!(Comma))?;
        } else {
            let _ = self.eat(exp!(Comma));
        }
        Ok(TokenStream::from_ast(&@expr))
    }
}
`,a);
  const {fn,tts,expr,attrs,p,_empty_attrs}=a;
  distinct([fn,tts,expr,attrs,p,_empty_attrs,"tree","self","Ok","token","TokenTree","TokenStream","AttrWrapper","exp","classify",
    "ForceCollect","Trailing","None","Restrictions","UsePreAttrPos","Base","PResult","triple","Error"]);
  const ctx=get(),spec=JSON.stringify(localModule(ctx.scope,"api"));
  providers(ctx);
  const comments=[...item.docs,...item.comments].map(line=>"    "+line).join("\n");
  return [...header,`import {token, TokenStream, TokenTree, classify, PResult, Ok, None} from ${spec};
import {exp, AttrWrapper, ForceCollect, Base, Restrictions, Trailing, UsePreAttrPos, triple} from ${spec};

export abstract class Parser extends Base {
${comments}
    public ${fn}(): PResult<TokenStream> {
        let self = this;
        if (self.token.kind === token.OpenBrace) {
            let tree: TokenTree = self.parse_token_tree();
            if (tree instanceof TokenTree.Token) throw Error("because the current token is a '{'");
            let ${tts} = TokenTree.Delimited(tree);
            self.eat(exp.Comma);
            return Ok(${tts});
        }
        let ${attrs} = AttrWrapper.empty();
        let ${expr} = self.collect_tokens(
            None,
            AttrWrapper.empty(),
            ForceCollect.Yes,
            (${p}, ${_empty_attrs}) => {
                let ${expr} = ${p}.parse_expr_res_after_attrs(Restrictions.STMT_EXPR, ${attrs}).expression;
                return triple(${expr}, Trailing.No, UsePreAttrPos.No);
            },
        );
        if (!classify.expr_is_complete(${expr})
            && self.token.kind !== token.CloseBrace
            && self.token.kind !== token.Eof
        ) {
            self.expect(exp.Comma);
        } else {
            self.eat(exp.Comma);
        }
        return Ok(TokenStream.from_ast(${expr}));
    }
}`,...footer,""].join("\n");
}

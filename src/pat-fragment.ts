import {item,parts,top} from "./fragment";
import {unitEnum} from "./unit-enum";
import {groupEnd} from "./rust";
import {projection,select,upstream,writeFragments} from "./projection";

// Select by-value let patterns and the no-recovery path. The intermediate
// pattern retains its own span, independent of the colon and initializer.
export async function patFragment(input?:string){
  const file="rustc_parse/src/parser/pat",t=await upstream(file,input);
  const source=["use rustc_ast::{self as ast,BindingMode,Mutability,Pat,PatKind};use rustc_ast::token;use rustc_errors::PResult;use rustc_span::{Ident,Span};use super::Parser;use crate::exp;"];
  const out=['import { BindingMode, Pat, PatKind } from "../../../rustc_ast/src/ast.partial";',
    'import { Span, Ident, DUMMY_NODE_ID, PResult, Option, Box, Ok, unsupported as err } from "../../../../src/ast";',
    'import { Some, None } from "../../../../src/compat";',
    'import { TokenKind as token } from "../../../rustc_ast/src/token.partial";',
    'import { exp } from "./token_type.partial";',
    'import { Parser as Base } from "./attr.partial";',""];
  for(const name of ["Expected","RecoverComma","RecoverColon","CommaRecoveryMode","PatternLocation"]){
    const def=item(t,"enum",name);
    source.push(def.tokens.join(" "));
    out.push(unitEnum(name,parts(def.body).map(p=>{
      if(p.length!==1)throw SyntaxError(name);
      return {name:p[0],docs:[]};
    })),"");
  }
  const impl=item(t,"impl","Parser");
  source.push(impl.head.join(" ")+" {");
  out.push("export class Parser extends Base {");
  function method(name:string,ranges:string[],lines:string[]){
    const f=item(impl.body,"fn",name),h=f.head;
    const start=top(h,"("),end=groupEnd(h,start);
    const body=select(f.body,...ranges);
    source.push(h.join(" ")+" { "+body.join(" ")+" }");
    const params=parts(h.slice(start+1,end-1)).slice(1);
    const ret=h.slice(end+1).join("").replace("PResult<'a,","PResult<")
      .replace("(Pat,bool)","{pat: Pat, trailing_vert: boolean}").replace("(Box<Pat>,bool)","{pat: Box<Pat>, colon: boolean}");
    out.push("    "+name+"("+params.map(p=>p.join("").replace(":",": ").replace(": bool",": boolean")).join(", ")+"): "+ret+" {",
      "        let self = this;",...lines.map(l=>"        "+l),"    }");
  }
  method("parse_pat_no_top_alt",["self.parse_pat_with_range_pat(true, expected, syntax_loc)"],
    ["return self.parse_pat_with_range_pat(true, expected, syntax_loc);"]);
  method("parse_pat_no_top_guard_inner",["let mut first_pat =", "self.parse_pat_no_top_alt(expected,syntax_loc)",
    "if !self.check(exp!(Or)) && self.token != token::OrOr {","return Ok((first_pat,trailing_vert)); }"],
    ["let first_pat = self.parse_pat_no_top_alt(expected, syntax_loc);",
      "if (!self.check(exp.Or) && self.token.kind !== token.OrOr) return Ok({pat: first_pat, trailing_vert: false});",
      "return err();"]);
  method("parse_pat_before_ty",["let (pat,trailing_vert) = self.parse_pat_no_top_guard_inner(expected,rc,RecoverColon::No,CommaRecoveryMode::LikelyTuple,Some(syntax_loc),)?;",
    "let pat = Box::new(pat); let colon = self.eat(exp!(Colon));","Ok((pat,colon))"],
    ["let { pat, trailing_vert } = self.parse_pat_no_top_guard_inner(expected, rc, RecoverColon.No, CommaRecoveryMode.LikelyTuple, Some(syntax_loc));",
      "let colon = self.eat(exp.Colon);","return Ok({pat: Box.new(pat), colon});"]);
  method("parse_pat_with_range_pat",["let mut lo = self.token.span;","let pat =","if self.eat_keyword(exp!(Underscore)) { PatKind::Wild } else if self.eat_keyword(exp!(Mut)) { self.parse_pat_ident_mut()? }",
    "else if self.can_be_ident_pat()","{ self.parse_pat_ident(BindingMode::NONE,syntax_loc)? }",
    "; let mut pat = self.mk_pat(lo.to(self.prev_token.span),pat);","Ok(pat)"],
    ["let lo = self.token.span;","let pat = self.eat_keyword(exp.Underscore) ? PatKind.Wild",
      "    : self.eat_keyword(exp.Mut) ? self.parse_pat_ident_mut()",
      "    : self.token.is_ident() ? self.parse_pat_ident(BindingMode.NONE, syntax_loc) : err();",
      "return Ok(self.mk_pat(Span.to(lo, self.prev_token.span), pat));"]);
  method("parse_pat_ident_mut",["let mut pat = self.parse_pat_no_top_alt(Some(Expected::Identifier),None)?;",
    "if let PatKind::Ident(BindingMode(br @ ByRef::No, m @ Mutability::Not), ..) = &mut pat.kind {",
    "*m = Mutability::Mut; }","Ok(pat.kind)"],
    ["let pat = self.parse_pat_no_top_alt(Some(Expected.Identifier), None);",
      'if (!(pat instanceof Pat) || !("mode" in pat.kind) || pat.kind.mode !== BindingMode.NONE) return err();',
      "pat.kind.mode = BindingMode.MUT;","return Ok(pat.kind);"]);
  method("parse_pat_ident",["let ident = self.parse_ident_common(false)?;","let sub =", "None",";","let pat =",
    "PatKind::Ident(binding_annotation,ident,sub)","; Ok(pat)"],
    ["let ident = self.parse_ident_common(false);","let sub = None;",
      "let pat = PatKind.Ident(binding_annotation, ident, sub);","return Ok(pat);"]);
  method("mk_pat_ident",["self.mk_pat(span,PatKind::Ident(ann,ident,None))"],
    ["return self.mk_pat(span, PatKind.Ident(ann, ident, None));"]);
  method("mk_pat",["Pat {kind,span,id:ast::DUMMY_NODE_ID}"],["return new Pat(DUMMY_NODE_ID, kind, span);"]);
  return projection(file,[...source,"}"],[...out,"}"]);
}
if(import.meta.main)await writeFragments([await patFragment()]);

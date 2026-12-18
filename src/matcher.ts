import {Token, TokenKind as K, close_delim} from "../output/rustc_ast/src/token.partial";
import type {TokenTree} from "../output/rustc_ast/src/tokenstream.partial";
import type {Parser} from "./quoted";
export type {Parser};
export {debug_assert} from "./compat";

export class NamedMatch {
  constructor(readonly seq:NamedMatch[]|null,readonly nt:TokenTree|null){}
}
export function MatchedSeq(seq:NamedMatch[]){return new NamedMatch(seq,null);}
export function MatchedSingle(nt:TokenTree){return new NamedMatch(null,nt);}
export function sequence(m:NamedMatch){
  if(!(m instanceof NamedMatch) || !m.seq)throw Error("expected sequence");
  return m.seq;
}
export type NamedMatches=Map<string,NamedMatch>;
export class NamedParseResult {
  constructor(readonly tag:"Success"|"Failure"|"Ambiguity",readonly matches:NamedMatches|null){}
}
export const Failure=new NamedParseResult("Failure",null);
export const Ambiguity=new NamedParseResult("Ambiguity",null);
export function Success(matches:NamedMatches){return new NamedParseResult("Success",matches);}

export type {Tracker} from "../output/rustc_expand/src/mbe/macro_rules.partial";
export function nonterminal_may_begin_with(kind:"tt",token:Token){
  return kind==="tt" && token.kind!==K.Eof && close_delim(token.kind)===null;
}
export function token_name_eq(t1:Token,t2:Token) {
  if(!(t1 instanceof Token) || !(t2 instanceof Token))throw Error("token");
  const a=t1.kind,b=t2.kind;
  if(typeof a==="number")return a===b;
  if(typeof b==="number")return false;
  const ia=t1.ident()??t1.lifetime(),ib=t2.ident()??t2.lifetime();
  if(ia && ib)return ia.id.name===ib.id.name && ia.kind===ib.kind;
  const l=literal(a),r=literal(b);
  if(l && r)return l.symbol===r.symbol && l.suffix===r.suffix && l.kind===r.kind;
  return false;
}

export {None,type Option} from "./compat";
export class Positions<T> {
  private items:T[]=[];
  clear(){this.items.length=0;}
  is_empty(){return !this.items.length;}
  pop(){return this.items.pop();}
  push(mp:T){this.items.push(mp);}
  append(other:Positions<T>){
    for(const mp of other.items)this.items.push(mp);
    other.clear();
  }
}

// Each arm owns its parser, so conversion to mutable never aliases another arm.
export class Cow<T extends Parser> {
  static Borrowed(base:{fresh():Parser}){return new Cow(base.fresh());}
  constructor(readonly parser:T){}
  get token(){return this.parser.token;}
  to_mut(){return this;}
  bump(){this.parser.bump();}
  parse_nonterminal(kind:"tt"){
    if(kind!=="tt")throw Error("unsupported fragment");
    return this.parser.parse_token_tree();
  }
}

function copyMatches(values:NamedMatch[]):NamedMatch[]{
  const result:NamedMatch[]=[];
  for(const m of values)result.push(m.seq?MatchedSeq(copyMatches(m.seq)):m);
  return result;
}
export class Rc<T extends NamedMatch[]> {
  private shared=false;
  constructor(private values:T){}
  static clone(rc:Rc<NamedMatch[]>){
    rc.shared=true;
    const other=new Rc(rc.values);
    other.shared=true;
    return other;
  }
  static make_mut(rc:Rc<NamedMatch[]>){
    if(rc.shared){
      rc.values=copyMatches(rc.values);
      rc.shared=false;
    }
    return rc.values;
  }
  static unwrap_or_clone(rc:Rc<NamedMatch[]>){return rc;}
  into_iter(){return this.values;}
}
export {Some} from "./compat";
export type ControlFlow<T>=T|undefined;
export const ControlFlow={
  Break<T>(result:T):T{return result;},
  Continue():undefined{return undefined;}
};
export function literal(k:Token["kind"]){
 if(typeof k==="object" && "value" in k && k.tag===K.Literal)return k.value;
 return null;
}

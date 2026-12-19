import {Pair,Quad} from "./stream";
import {TokenPair,type Ident,type Span} from "./parse-compat";
import {Token,IdentKind,TokenKind} from "../output/rustc_ast/src/token.partial";
import type {TokenTree} from "../output/rustc_ast/src/tokenstream.partial";
import type {DelimiterValue} from "../output/rustc_ast/src/token.partial";
import {DelimSpan,DelimSpacing} from "../output/rustc_ast/src/tokenstream.partial";
import type {KleeneOp} from "../output/rustc_expand/src/mbe.partial";
import {Transparency} from "../output/rustc_span/src/hygiene.partial";

export {Token,TokenKind as token,Delimiter} from "../output/rustc_ast/src/token.partial";
export {TokenTree,TokenStream,DelimSpacing,DelimSpan,Spacing} from "../output/rustc_ast/src/tokenstream.partial";
export {Vec} from "./stream";
export {Ident,Span,ParseSess} from "./parse-compat";
export {NamedMatch} from "./matcher";
export {None,type Option,type usize} from "./compat";
export type ParseNtResult=TokenTree;
export type MacroRulesNormalizedIdent=string;
export const MacroRulesNormalizedIdent={new(ident:Ident){return ident.name;}};
export type FxHashMap<K,V>=Map<K,V>;
export type PResult<T>=T;
export function Ok<T>(value:T):T{return value;}
export type LocalExpnId=number;
export {Transparency};
export class Marker {
  constructor(readonly expand_id:LocalExpnId,readonly transparency:Transparency){}
  // Only root-context tokens are currently supported. Never mutate the source.
  mark_span(span:Span) {
    if(!span || this.transparency!==Transparency.SemiOpaque)throw Error("unsupported syntax context");
  }
}
export function from_ast_ident(ident:Ident){
  return Token.new(new TokenPair(TokenKind.Ident,ident.name,IdentKind.Normal),ident.span);
}
export class Repeat {
  constructor(public idx:number,readonly len:number){}
}
class Entry<T>{
  constructor(private value:T|undefined){}
  unwrap(){if(this.value===undefined)throw RangeError("empty stack");return this.value;}
}
export class SmallVec<T>{
  private values:T[]=[];
  push(value:T){this.values.push(value);}
  pop(){return new Entry(this.values.pop());}
  last_mut(){return new Entry(this.values.at(-1));}
}
export function smallvec<T>(value:T){
  const result=new SmallVec<T>();
  result.push(value);
  return result;
}
export const FrameKind={
  Delimited(delim:DelimiterValue,span:DelimSpan,spacing:DelimSpacing){
    if(!(span instanceof DelimSpan)||!(spacing instanceof DelimSpacing))throw Error("delimiter");
    return {tag:"Delimited",delim,span:DelimSpan.from_pair(span.open,span.close),spacing:DelimSpacing.new(spacing.open,spacing.close),sep:null,kleene_op:null} as const;
  },
  Sequence(sep:Token|null,kleene_op:KleeneOp){
    return {tag:"Sequence" as const,delim:null,span:null,spacing:null,sep,kleene_op};
  }
};
export type FrameKind=ReturnType<(typeof FrameKind)[keyof typeof FrameKind]>;
export function pluralize(len:number){return len===1?"":"s";}
export function format(template:string,left:string,n:number,s:string,right:string,m:number,t:string){
  const p=template.split("{}");
  return p[0]+left+p[1]+n+p[2]+s+p[3]+right+p[4]+m+p[5]+t+p[6];
}
// Preserve unwrapped tt input spans. Collision tracking requires the hygiene map.
export function maybe_use_metavar_location(_psess:unknown,_stack:unknown,_sp:Span,tt:TokenTree,_marker:Marker){
  if(!(tt instanceof Pair) && !(tt instanceof Quad))throw Error("capture");
  return tt;
}

export class Size {
  constructor(readonly len:number,readonly id:string,readonly msg:string){}
  static Constraint<T extends Size>(this:new(len:number,id:string,msg:string)=>T,len:number,id:string){
    return new this(len,id,"");
  }
  static Contradiction<T extends Size>(this:new(len:number,id:string,msg:string)=>T,msg:string){
    return new this(0,"",msg);
  }
}
export function MustRepeatOnce({span}:{span:Span}){
  return {span,message:"must repeat once"};
}
export function MacroVarStillRepeating({span,ident}:{span:Span,ident:string}){
  return {span,message:"macro variable still repeating "+ident};
}
export function MetaVarsDifSeqMatchers({span,msg}:{span:Span,msg:string}){
  return {span,message:msg};
}
// Avoid merging frame, repetition and token vector shapes at native pop sites.
class RepeatEntry{
  constructor(private value:Repeat|undefined){}
  unwrap(){if(this.value===undefined)throw RangeError("empty stack");return this.value;}
}
export class Repeats{
  private values:Repeat[]=[];
  iter(){return this.values;}
  push(value:Repeat){this.values.push(value);}
  pop(){this.values.pop();}
  last_mut(){return new RepeatEntry(this.values.at(-1));}
}
class ResultEntry{
  constructor(private value:ResultVec|undefined){}
  unwrap(){if(this.value===undefined)throw RangeError("empty stack");return this.value;}
}
export class Results{
  private values:ResultVec[]=[];
  push(value:ResultVec){this.values.push(value);}
  pop(){return new ResultEntry(this.values.pop());}
  is_empty(){return this.values.length===0;}
}
type ResultVec=import("./stream").Vec<TokenTree>;
export function assertSpan(span:DelimSpan){if(!(span instanceof DelimSpan))throw Error("span");}

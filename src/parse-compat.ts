import {SourceMap} from "../output/rustc_span/src/source_map.partial";
import {AttrIdGenerator} from "../output/rustc_ast/src/attr/mod.partial";
export type { u8, u16, Option, bool } from "./compat";
export type Symbol = string;

// Track root and local opaque definition-site marks. Mixed-site hygiene is not modeled.
import {Edition,DEFAULT_EDITION,at_least_rust_2024} from "../output/rustc_span/src/edition.partial";
import {Ident} from "../output/rustc_span/src/symbol.partial";
export {Ident};
export type Span = {lo:number; hi:number; edition?:Edition; def_site?:number};

// Opaque types only used by variants outside the selected parse path.
declare const opaque: unique symbol;
type Opaque<T> = {readonly [opaque]: T};
export type MetaVarKind = Opaque<"MetaVarKind">;
export type ErrorGuaranteed = Opaque<"ErrorGuaranteed">;
export type {AttrStyle} from "../output/rustc_ast/src/ast.partial";

// Keep tuple positions in separate slots so native code doesn't need to
// bounds-check a heterogeneous array. Unit variants remain numeric.
// Distinct field names keep triples out of identifier/lifetime pair matches.
export class Triple<K,A,B,C> {
  constructor(readonly tag:K, readonly left:A, readonly middle:B, readonly right:C) {}
}
type Fields<K,T> = T extends [infer A] ? {value:A}
  : T extends [infer A,infer B] ? {first:A; second:B}
  : T extends [infer A,infer B,infer C] ? Triple<K,A,B,C>
  : never;
export type Tuple<T,F extends Partial<Record<keyof T,readonly unknown[]>>> = {
  [K in keyof T]: K extends keyof F ? {tag:T[K]} & Fields<T[K],F[K]> : T[K]
}[keyof T];

import { Chars, u32 } from "./compat";
export type { str, usize, u32 } from "./compat";
export type BytePos = u32;
export const BytePos = u32;
export const Span = {
  ctxt(span:Span) { return span.def_site ?? 0; },
  with_def_site_ctxt(span:Span,id:number):Span {
    return Span.with_ctxt(span,id);
  },
  with_ctxt(span:Span,ctxt:number):Span {
    if(Span.ctxt(span)===ctxt)return span;
    const {lo,hi,edition}=span;
    const result:Span=edition===undefined?{lo,hi}:{lo,hi,edition};
    if(ctxt!==0)result.def_site=ctxt;
    return result;
  },
  shrink_to_lo(span:Span):Span { return Span.with_hi(span,span.lo); },
  shrink_to_hi(span:Span):Span {
    return Span.with_lo(span,span.hi);
  },
  with_lo(span:Span,lo:number):Span {
    const {hi,edition}=span;
    return Span.with_ctxt(edition===undefined?{lo,hi}:{lo,hi,edition},Span.ctxt(span));
  },
  // Called only for ASCII punctuation in a compound operator.
  start_point(span:Span):Span { return Span.with_hi(span,span.lo+1); },
  at_least_rust_2024(span:Span) { return at_least_rust_2024(Span.edition(span)); },
  edition(span:Span) {
    return "edition" in span && span.edition!==undefined ? span.edition : DEFAULT_EDITION;
  },
  is_dummy(s:Span) { return s.lo===0 && s.hi===0; },
  with_hi(start:Span,hi:number):Span { return Span.with_ctxt({lo:start.lo,hi},Span.ctxt(start)); },
  to(start:Span,end:Span):Span { return Span.with_hi(start,end.hi); },
  with_root_ctxt(lo: BytePos, hi: BytePos): Span {
    return {lo:u32(lo),hi:u32(hi)};
  },
};
export const Symbol = { intern(text:string) { return text; } };
export enum Mode { Str }
class IdentError {
  readonly error:SyntaxError;
  constructor(span:Span,private readonly diagnostics:SyntaxError[]) {
    this.error=new SyntaxError("expected identifier at byte "+span.lo);
  }
  emit() { this.diagnostics.push(this.error); }
}

export type DiagCtxtHandle=ParseSess;
class FatalDiagnostic {
  private prefix="";
  constructor(readonly span:Span,readonly message:string){}
  code(code:string){this.prefix=code+": ";}
  emit_fatal():never{throw SyntaxError(this.prefix+this.message+" at byte "+this.span.lo);}
}

export const diagnostics={
  DocCommentDoesNotDocumentAnything({span}:{span:Span,missing_comma:null}){
    return {span,message:"E0585: found a documentation comment that doesn't document anything"};
  },
  CrDocComment(span:Span,block:boolean){
    return {span,message:"bare CR not allowed in "+(block?"block ":"")+"doc-comment"};
  },
};

export class ParseSess {
  readonly attr_id_generator=AttrIdGenerator.new();
  dcx(){return this;}
  struct_span_fatal(span:Span,message:string){return new FatalDiagnostic(span,message);}
  error_on_forbidden_inner_attr(span:Span):never {
    return this.struct_span_fatal(span,"an inner attribute is not permitted in this context").emit_fatal();
  }
  emit_err(diag:{span:Span,message:string}):never{
    return this.struct_span_fatal(diag.span,diag.message).emit_fatal();
  }
  create_err(diag:{span:Span,message:string}){return new SyntaxError(diag.message+" at "+diag.span.lo);}
  private readonly map=new SourceMap();
  source_map() { return this.map; }
  bad_case(span:Span,kw:Symbol) { this.diagnostics.push(new SyntaxError("expected "+kw+" at byte "+span.lo)); }
  readonly diagnostics:SyntaxError[]=[];
  expected_ident_found_err(span:Span) { return new IdentError(span,this.diagnostics); }
  expected_ident_found(span:Span,_recover:boolean):never { throw this.expected_ident_found_err(span).error; }
  readonly symbol_gallery = new Map<string,Span>();
}

// Rust slices use byte offsets. A lexer usually asks for consecutive ranges
// in the same string, so retain the last boundary without allocating a map.
export class Utf8 {
  private chars:Chars;
  private readonly bytes:number;
  constructor(private readonly text:string){
    this.chars=new Chars(text);
    this.bytes=this.chars.len();
  }
  private index(offset:number,edge:"start"|"end"){
    if(this.bytes===this.text.length)return offset;
    const remaining=this.bytes-offset;
    if(this.chars.len()<remaining)this.chars=new Chars(this.text,0,this.bytes);
    while(this.chars.len()>remaining)this.chars.next();
    if(this.chars.len()!==remaining)throw RangeError("Invalid UTF-8 "+edge);
    return this.chars.utf16_offset();
  }
  slice(start:number,end=this.bytes){
    if(!Number.isInteger(start) || !Number.isInteger(end) || start<0 || start>end || end>this.bytes)
      throw RangeError("UTF-8 range out of bounds");
    return this.text.slice(this.index(start,"start"),end===this.bytes?this.text.length:this.index(end,"end"));
  }
}

export function utf8(text:string,start:number,end?:number) {
  return new Utf8(text).slice(start,end);
}

// Only the second member of each pair belongs to the destination enum.
type Outputs<T> = T extends readonly [number,infer V,...infer R] ? V | Outputs<R> : never;
export function lookup<const T extends readonly number[]>(key:number,entries:T):Outputs<T> {
  for (let i=0;i<entries.length;i+=2) if (entries[i]===key) return entries[i+1] as Outputs<T>;
  throw new Error("unsupported token "+key);
}

export { cases, Some, None } from "./compat";
type Tagged = number | { tag:number };
export function tag<T extends Tagged>(kind:T):T extends number ? T : T extends {tag:infer N} ? N : never;
export function tag(kind:Tagged) {
  if (typeof kind==="number") return kind;
  // Bun Native AOT needs separate reads for triples and the smaller records.
  if (kind instanceof Triple) return kind.tag;
  return kind.tag;
}

// A list of unit conversions, a unary payload forwarded unchanged, then
// a wildcard. Preserve zero-valued enum members and distinguish None.
export function match<T extends Tagged, const P extends readonly (number|null)[], B extends number, C extends number>(
  kind:T, pairs:P,
  from:B,to:C,fallback:null,
):Outputs<P>|{tag:C;value:Extract<T,{tag:B;value:unknown}>["value"]}|null {
  if (typeof kind==="number") {
    for (let i=0;i<pairs.length;i+=2) if (kind===pairs[i]) return pairs[i+1] as Outputs<P>;
  } else if (typeof kind==="object" && "value" in kind && kind.tag===from) {
    return {tag:to,value:kind.value as Extract<T,{tag:B;value:unknown}>["value"]};
  }
  return fallback;
}

export { None as _, None as returnNone } from "./compat";
type Action<R extends Tagged> = Extract<R,number> | null | {tag:Extract<R,{tag:number;first:string;second:unknown}>["tag"];prefix:string};

// The translator checks coverage and that no arm follows a wildcard for
// the same left variant. Compile the rows once instead of scanning per token.
export function pairRules<R extends Tagged>(
  rules:readonly [number|number[],number|null,Action<R>][],
) {
  const rows=new Map<number,Map<number|null,Action<R>>>();
  for (let i=0;i<rules.length;i++) {
    const left=rules[i][0],right=rules[i][1],action=rules[i][2];
    const keys=typeof left==="number"?[left]:left;
    for (let j=0;j<keys.length;j++) {
      const key=keys[j];
      const row=rows.get(key) ?? new Map<number|null,Action<R>>();
      if (row.has(right) || row.has(null)) throw new Error("overlapping pair pattern");
      row.set(right,action);
      rows.set(key,row);
    }
  }
  return (left:Tagged,right:Tagged):R|null=>{
    const row=rows.get(tag(left));
    if (!row) throw new Error("missing pair pattern");
    const key=tag(right);
    const action=row.has(key)?row.get(key):row.get(null);
    if (action===undefined) throw new Error("missing pair fallback");
    if (typeof action==="number" || action===null) return action;
    if (typeof right==="number" || !("first" in right) || !("second" in right))
      throw new Error("missing pair payload");
    return {tag:action.tag,first:Symbol.intern(action.prefix+String(right.first)),second:right.second} as Extract<R,{tag:number;first:string;second:unknown}>;
  };
}

// Keep constant and payload arms at separate call sites. Each generated
// two-arm match has exactly one non-numeric variant.
export function flag(value:Tagged,first:number,yes:boolean,last:number,no:boolean) {
  if(typeof value!=="number") return yes;
  if(value===last) return no;
  throw Error("unmatched variant "+first);
}
export function matchBool<T extends Tagged>(value:T,first:number[],yes:boolean,last:number,
    no:(arg:Extract<T,{value:unknown}>["value"])=>boolean):boolean {
  if(typeof value==="number") {
    if(first.includes(value)) return yes;
    throw Error("unmatched variant "+last);
  }
  if(typeof value!=="object" || !("value" in value)) throw Error("missing payload");
  return no(value.value as Extract<T,{value:unknown}>["value"]);
}

export function variants(kinds:Record<string,string|number>,pattern:string):number[] {
  const ids=new Map(Object.entries(kinds));
  return pattern.split("|").map(name=>{
    const key=ids.get(name);
    if (typeof key!=="number") throw Error("unknown variant "+name);
    return key;
  });
}

export const DUMMY_SP:Span={lo:0,hi:0};
export function is_some<T>(value:T|null) { return value!==null; }
// Keep (Ident, IdentKind) predicates separate from bare Ident callbacks.
export function test<T extends {id:Ident;kind:number}>(pair:T|null,predicate:(pair:T)=>boolean) {
  return pair!==null && predicate(pair);
}
export function is_some_and<T>(value:T|null,f:(arg:T)=>boolean) {
  return value!==null && f(value);
}
// Keep separate call sites for the two callback pairs. Sharing a single
// invocation merges the identifier and lifetime lambdas in Bun Native AOT.
export function id<T extends Tagged,A extends number,B extends number,R>(
  value:T,a:A,make:(name:Symbol,kind:Extract<T,{tag:A,second:number}>["second"])=>R,
  b:B,keep:(id:Ident,kind:Extract<T,{tag:B,second:number}>["second"])=>R,fallback:null,
):R|null {
  if(typeof value!=="object" || !("first" in value) || !("second" in value)) return fallback;
  if(value.tag===a && typeof value.first==="string")
    return make(value.first,value.second as Extract<T,{tag:A,second:number}>["second"]);
  if(value.tag===b && value.first instanceof Ident)
    return keep(Ident.new(value.first.name,value.first.span),value.second as Extract<T,{tag:B,second:number}>["second"]);
  return fallback;
}

export function lt<T extends Tagged,A extends number,B extends number,R>(
  value:T,a:A,make:(name:Symbol,kind:Extract<T,{tag:A,second:number}>["second"])=>R,
  b:B,keep:(id:Ident,kind:Extract<T,{tag:B,second:number}>["second"])=>R,fallback:null,
):R|null {
  if(typeof value!=="object" || !("first" in value) || !("second" in value)) return fallback;
  if(value.tag===a && typeof value.first==="string")
    return make(value.first,value.second as Extract<T,{tag:A,second:number}>["second"]);
  if(value.tag===b && value.first instanceof Ident)
    return keep(Ident.new(value.first.name,value.first.span),value.second as Extract<T,{tag:B,second:number}>["second"]);
  return fallback;
}

// The current root-context representation of Ident compares names only.
// Numeric variants need no allocation, even on a failed expectation.
export function token_eq(a:Tagged,b:Tagged):boolean {
  if(typeof a==="number") return typeof b==="number" && a===b;
  if(typeof b==="number") return false;
  if(a===b)return true;
  if(typeof a!=="object" || typeof b!=="object" || a.tag!==b.tag) return false;
  if(a instanceof Triple && b instanceof Triple)
    return a.left===b.left && a.middle===b.middle && a.right===b.right;
  if("first" in a && "first" in b && "second" in a && "second" in b) {
    const same=a.first===b.first || (a.first instanceof Ident && b.first instanceof Ident && a.first.name===b.first.name);
    return same && a.second===b.second;
  }
  if(!("value" in a) || !("value" in b)) return false;
  const x=a.value,y=b.value;
  if(x===y) return true;
  if(!x || !y || typeof x!=="object" || typeof y!=="object") return false;
  if("kind" in x && "kind" in y && "symbol" in x && "symbol" in y && "suffix" in x && "suffix" in y)
    return x.symbol===y.symbol && x.suffix===y.suffix && token_eq(x.kind as Tagged,y.kind as Tagged);
  if("tag" in x && "tag" in y) return token_eq(x as Tagged,y as Tagged);
  return false;
}

// Keep parser results separate from the token stream's Ok call sites so
// native code can retain the concrete identifier and delimiter fields.
export function Ok<T>(value:T):T { return value; }

// Resolve unit-variant pair patterns once. The hot path indexes by tag and split width.
export function splitRules<K extends Tagged>(kinds:Record<string,string|number>,arms:string[]) {
  const table=new Map<number,readonly [Extract<K,number>,Extract<K,number>]>();
  const ids=new Map(Object.entries(kinds));
  function unit(name:string) {
    const value=ids.get(name);
    if(typeof value!=="number")throw Error("unknown variant "+name);
    return value as Extract<K,number>;
  }
  for(const arm of arms) {
    const m=/^\((\w+),([12])\) => \((\w+),(\w+)\)$/.exec(arm);
    if(!m)throw SyntaxError(arm);
    const key=unit(m[1])*2+Number(m[2]);
    if(table.has(key))throw Error("duplicate split "+arm);
    table.set(key,[unit(m[3]),unit(m[4])]);
  }
  return (kind:Tagged,n:number)=>{
    if(n!==1 && n!==2)throw RangeError("invalid split width");
    return typeof kind==="number"?table.get(kind*2+n)??null:null;
  };
}

// The expected keyword is ASCII. Never fold a Unicode lookalike into it.
export function eq_ignore_ascii_case(name:string,kw:string) {
  return /^[\x00-\x7f]*$/.test(name) && name.toLowerCase()===kw.toLowerCase();
}
export {Case} from "../output/rustc_ast/src/util/case";

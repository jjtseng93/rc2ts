import type {Token} from "../output/rustc_ast/src/token.partial";
import type {Span,Ident} from "./parse-compat";
export {type Option,type usize,type Variant} from "./compat";
export {Ident,Span} from "./parse-compat";
export {Token,type DelimiterValue as Delimiter} from "../output/rustc_ast/src/token.partial";
export {DelimSpacing,DelimSpan} from "../output/rustc_ast/src/tokenstream.partial";
export type Vec<T>=T[];

// Only the tt fragment is needed by the initial macro patterns.
export type NonterminalKind="tt";
export const NonterminalKind={
  from_symbol(name:string,_edition?:number):NonterminalKind {
    if(name!=="tt")throw SyntaxError("unsupported fragment specifier "+name);
    return name;
  }
};

// A common property layout keeps the native lexer and matcher monomorphic.
// Each payload has its own slots so a repetition never aliases a delimiter.
export function tok<T>() {
  return <K extends string>(tag:K)=>(token:T)=>({tag,token,decl:null,dspan:null,spacing:null,delimited:null,seq:null,span:null,ident:null});
}
export function decl<T>() {
  return <K extends string>(tag:K)=>(decl:T)=>({tag,token:null,decl,dspan:null,spacing:null,delimited:null,seq:null,span:null,ident:null});
}
export function seq<S,T>() {
  return <K extends string>(tag:K)=>(dspan:S,seq:T)=>({tag,token:null,decl:null,dspan,spacing:null,delimited:null,seq,span:null,ident:null});
}
export function ref<S,T>() {
  return <K extends string>(tag:K)=>(span:S,ident:T)=>({tag,token:null,decl:null,dspan:null,spacing:null,delimited:null,seq:null,span,ident});
}
export function delim<S,P,T>() {
  return <K extends string>(tag:K)=>(dspan:S,spacing:P,delimited:T)=>({tag,token:null,decl:null,dspan,spacing,delimited,seq:null,span:null,ident:null});
}
export {as_open_token_kind,as_close_token_kind,TokenKind} from "../output/rustc_ast/src/token.partial";
export {tag,Triple} from "./parse-compat";

class Location<K,V> {
  constructor(readonly tag:K,readonly data:V){}
}
// Store all matcher operands in the same order for Bun native property access.
function operands<A,B,C,D,E,F,G,H,I,J,L>(token:A,op:B,num_metavar_decls:C,idx_first_after:D,next_metavar:E,seq_depth:F,idx_first:G,separator:H,span:I,bind:J,kind:L) {
  const fields={token,op,num_metavar_decls,idx_first_after,next_metavar,seq_depth,idx_first,separator,span,bind,kind};
  type Fields=typeof fields;
  return fields as {[K in keyof Fields as Fields[K] extends undefined ? never : K]:Fields[K]};
}
const u=undefined;
export const loc={
  Token:<T extends {token:Token}>(d:T)=>new Location("Token" as const,operands(d.token,u,u,u,u,u,u,u,u,u,u)),
  Sequence:<T extends {op:number,num_metavar_decls:number,idx_first_after:number,next_metavar:number,seq_depth:number}>(d:T)=>
    new Location("Sequence" as const,operands(u,d.op,d.num_metavar_decls,d.idx_first_after,d.next_metavar,d.seq_depth,u,u,u,u,u)),
  SequenceKleeneOpNoSep:<T extends {op:number,idx_first:number}>(d:T)=>
    new Location("SequenceKleeneOpNoSep" as const,operands(u,d.op,u,u,u,u,d.idx_first,u,u,u,u)),
  SequenceSep:<T extends {separator:Token}>(d:T)=>new Location("SequenceSep" as const,operands(u,u,u,u,u,u,u,d.separator,u,u,u)),
  SequenceKleeneOpAfterSep:<T extends {idx_first:number}>(d:T)=>
    new Location("SequenceKleeneOpAfterSep" as const,operands(u,u,u,u,u,u,d.idx_first,u,u,u,u)),
  MetaVarDecl:<T extends {span:Span,bind:Ident,kind:NonterminalKind,next_metavar:number,seq_depth:number}>(d:T)=>
    new Location("MetaVarDecl" as const,operands(u,u,u,u,d.next_metavar,d.seq_depth,u,u,d.span,d.bind,d.kind)),
  Eof:new Location("Eof" as const,null),
};
export class Locs<T extends Location<string,unknown>> {
  private values:T[]=[];
  push(t:T){this.values.push(t);}
  set(i:number,t:T){
    if(i<0 || i>=this.values.length)throw RangeError("matcher position");
    this.values.splice(i,1,t);
  }
  len(){return this.values.length;}
  at(i:number){
    if(i<0 || i>=this.values.length)throw RangeError("matcher position");
    const value=this.values.at(i);
    if(!(value instanceof Location))throw RangeError("matcher position");
    return value;
  }
}

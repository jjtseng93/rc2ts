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
export {tag} from "./parse-compat";

class Location<K,V> {
  constructor(readonly tag:K,readonly data:V){}
}
export function loc<T>() {
  return <K extends string>(tag:K)=>(data:T)=>new Location(tag,data);
}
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
    const value=this.values[i];
    if(!(value instanceof Location))throw RangeError("matcher position");
    return value;
  }
}

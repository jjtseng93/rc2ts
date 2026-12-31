import {identifier} from "./host-syn-buffer";
import type {Span} from "./host-syn-stream";

// Immutable source-backed nodes retain byte spans through Clone. Mutable
// argument lists, patterns and receiver options clone by value.
export class SyntaxNode {
  constructor(readonly text:string,readonly site:Span){}
  span(){return this.site;}
  clone(){return new SyntaxNode(this.text,this.site);}
  toString(){return this.text;}
}
export class Ident {
  constructor(readonly text:string,readonly site:Span){}
  toString(){return this.text;}
  span(){return this.site;}
  static new(word:string,span:Span){
    if(!identifier(word)||word.startsWith("r#"))throw Error("invalid proc_macro2 identifier");
    return new Ident(word,span);
  }
  clone(){return new Ident(this.text,this.site);}
}
export class Generics {
  toString(){return this.text;}
  span(){return this.site;}
  constructor(readonly text:string,readonly site:Span,readonly where_clause=""){}
  clone(){return new Generics(this.text,this.site,this.where_clause);}
}
export type Visibility=string;
export type Type=SyntaxNode;
export type Path=SyntaxNode;
export type WhereClause=SyntaxNode;
export function join(list:readonly {text:string}[],separator:string){
  const output:string[]=[];
  for(const x of list)output.push(x.text);
  return output.join(separator);
}

export class Attribute {
  toString(){return this.text;}
  span(){return this.site;}
  constructor(readonly text:string,readonly site:Span,private readonly names:string[]){}
  path(){return {segments:this.names.map(ident=>({ident}))};}
  clone(){return new Attribute(this.text,this.site,this.names);}
  static parse_outer(input:{outer():Attribute[]}){return input.outer();}
}
class Part {
  constructor(private text:string|null){}
  take(){
    const word=this.text;
    this.text=null;
    return word;
  }
  clone(){return new Part(this.text);}
  get value(){return this.text;}
  toString(){return this.text??"";}
}

export const Pat={Ident:"Ident",Other:"Other"} as const;
type Pattern={attrs:Attribute[];by_ref:string|null;mutability:string|null;ident:Ident;subpat:string|null};
export class PatIdent {
  readonly tag="Ident";
  readonly by_ref:Part;
  readonly mutability:Part;
  readonly subpat:Part;
  constructor(private readonly input:Pattern,private site=input.ident.site){
    this.by_ref=new Part(input.by_ref);
    this.mutability=new Part(input.mutability);
    this.subpat=new Part(input.subpat);
  }
  span(){return this.site;}
  clone(){
    return new PatIdent({attrs:this.input.attrs.slice(),by_ref:this.by_ref.value,mutability:this.mutability.value,
      ident:this.input.ident.clone(),subpat:this.subpat.value},this.site);
  }
  toString(){
    return [join(this.input.attrs," "),this.by_ref.value,this.mutability.value,this.input.ident.text,this.subpat.value].join(" ").trim();
  }
}
export class OtherPat {
  constructor(readonly text:string,readonly site:Span){}
  toString(){return this.text;}
  span(){return this.site;}
  readonly tag="Other";
  clone(){return new OtherPat(this.text,this.site);}
}
export const FnArg={
  Receiver:"Receiver",Typed:"Typed",
  receiver(arg:Receiver|PatType){
    if(!(arg instanceof Receiver))throw TypeError("expected receiver");
    return arg;
  },
  typed(arg:Receiver|PatType){
    if(!(arg instanceof PatType))throw TypeError("expected typed argument");
    return arg;
  }
} as const;
export const ReceiverKind={Reference:"Reference",Typed:"Typed",Value:"Value"} as const;
export class Receiver {
  readonly tag="Receiver";
  readonly mutability:Part;
  constructor(readonly attrs:Attribute[],readonly reference:string,mut:string|null,readonly typed:string,
    readonly kind:keyof typeof ReceiverKind){
    this.mutability=new Part(mut);
  }
  clone(){return new Receiver(this.attrs.slice(),this.reference,this.mutability.value,this.typed,this.kind);}
  toString(){return [join(this.attrs," "),this.reference,this.mutability.value,"self",this.typed].join(" ").trim();}
}
export class PatType {
  readonly tag="Typed";
  constructor(readonly attrs:Attribute[],public pat:PatIdent|OtherPat,private readonly ty:string){}
  clone(){
    const p=this.pat;
    if(p instanceof PatIdent)return new PatType(this.attrs.slice(),p.clone(),this.ty);
    if(p instanceof OtherPat)return new PatType(this.attrs.slice(),p.clone(),this.ty);
    throw TypeError("expected a parameter pattern");
  }
  toString(){
    const p=this.pat;
    return join(this.attrs," ")+" "+(p instanceof PatIdent?p.toString():p.text)+" : "+this.ty;
  }
}
export class Signature {
  constructor(private header:string,readonly inputs:(Receiver|PatType)[],private tail:string,private output:string){}
  clone(){
    const inputs:(Receiver|PatType)[]=[];
    for(const arg of this.inputs){
      if(arg instanceof Receiver)inputs.push(arg.clone());
      else if(arg instanceof PatType)inputs.push(arg.clone());
      else throw TypeError("expected a function argument");
    }
    return new Signature(this.header,inputs,this.tail,this.output);
  }
  toString(){
    const values:string[]=[];
    for(const arg of this.inputs){
      if(arg instanceof Receiver)values.push(arg.toString());
      else if(arg instanceof PatType)values.push(arg.toString());
      else throw TypeError("expected a function argument");
    }
    return this.header+"("+values.join(" , ")+this.tail+") "+this.output;
  }
}

export function cloned(values:readonly Attribute[]){
  const out:Attribute[]=[];
  for(const v of values){
    if(!(v instanceof Attribute))throw TypeError("expected attribute");
    out.push(v.clone());
  }
  return out;
}
export function patternSite(p:OtherPat|PatIdent){
  return p instanceof PatIdent?p.span():p.site;
}
export function asIdent(p:OtherPat|PatIdent){
  if(!(p instanceof PatIdent))throw TypeError("expected identifier pattern");
  return p;
}

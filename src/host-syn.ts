// Bun-side adapters for the subset of syn, quote and synstructure used by
// compiler derives. TokenStream holds Rust source tokens, never JS to eval.
export type TokenStream=string;
export type Fields=Variant;
export const Fields={Named:"Named",Unnamed:"Unnamed",Unit:"Unit"} as const;
export type Ident=string;
export class Span {
  constructor(readonly start:number,readonly end:number){}
  span(){return this;}
}
export class Spanned {
  constructor(readonly span:Span|null,private tokens:TokenStream){}
  toString(){return this.tokens;}
}
export function quote_spanned(span:Span,tokens:string){return new Spanned(span,tokens);}
export function format_ident(id:string){
  if(!/^[\p{ID_Start}_]\p{ID_Continue}*$/u.test(id))throw SyntaxError("expected Rust identifier");
  return id;
}
export declare namespace proc_macro2 { type TokenStream=string; }
export const quote=String.raw;
// Keep the iterator for variants separate from that for quoted names.
// The latter holds strings, the former carries a structured Rust field list.
export function mapVariants(values:readonly Variant[],f:(value:Variant)=>string){
  const tokens:string[]=[];
  for(const value of values)tokens.push(f(value));
  return tokens;
}
export function mapTokens<T>(values:readonly T[],f:(value:T)=>string){
  const tokens:string[]=[];
  for(const value of values)tokens.push(f(value));
  return tokens;
}
export function parse_quote(token:string){
  if(token.includes(":"))return bounded(token);
  if(!/^'[\p{ID_Start}_]\p{ID_Continue}*$/u.test(token))throw SyntaxError("expected a lifetime");
  return token;
}
// parse_quote! with an interpolated identifier and trait bound.
function bounded(param:string){
  const sep=param.indexOf(":");
  if(sep<1||!param.slice(sep+1).trim())throw SyntaxError("missing bound");
  format_ident(param.slice(0,sep).trim());return param;
}
export const u8={MAX:255};
export function mapIndexed(values:readonly VariantInfo[],f:(index:number,vi:VariantInfo)=>string){
  let result="";
  for(let i=0;i<values.length;i++)result+=f(i,values[i])+" ";
  return result;
}
export function mapBindings(values:readonly BindingInfo[],f:(b:BindingInfo)=>string){
  let result="";
  for(const b of values)result+=f(b)+" ";
  return result;
}
export interface ToTokens { to_token_stream():TokenStream; }
export enum Data { Struct,Enum,Union }
export enum BindStyle { Ref,RefMut,Move,MoveMut }
export enum AddBounds { Generics, Fields }
export type GenericKind="Lifetime"|"Type"|"Const";
export class GenericParam {
  constructor(readonly kind:GenericKind,readonly name:string,readonly declaration=name){}
}
export class GenericArgument {
  constructor(public kind:GenericKind,public value:string){}
  replace(kind:GenericKind,value:string){this.kind=kind;this.value=value;}
}
export class GenericArguments implements ToTokens {
  readonly args:GenericArgument[]=[];
  constructor(params:readonly GenericParam[]){
    for(const p of ordered(params))this.args.push(new GenericArgument(p.kind,p.name));
  }
  parse_quote(){
    if(!this.args.length)throw SyntaxError("expected angle-bracketed generic arguments");
    const parsed=new GenericArguments([]);
    // syn parses a single identifier (including a bare const parameter)
    // as a type. Only literals and braces unambiguously denote consts.
    for(const arg of this.args)parsed.args.push(new GenericArgument(arg.kind==="Const"?"Type":arg.kind,arg.value));
    return parsed;
  }
  to_token_stream(){
    if(!this.args.length)return "";
    let result="<";
    for(const p of this.args)result+=(result==="<"?"":",")+p.value;
    return result+">";
  }
}
export class Lifetime {
  constructor(readonly ident:string){}
}
class Lifetimes {
  constructor(private params:readonly GenericParam[]){}
  any(f:(x:{lifetime:Lifetime})=>boolean){
    for(const p of this.params){
      if(!(p instanceof GenericParam))throw TypeError("expected a generic parameter");
      if(p.kind==="Lifetime"&&f({lifetime:new Lifetime(p.name.slice(1))}))return true;
    }
    return false;
  }
}
function ordered(params:readonly GenericParam[]){
  const result:GenericParam[]=[];
  const types:GenericParam[]=[];
  for(const p of params){
    if(!(p instanceof GenericParam))throw TypeError("expected a generic parameter");
    if(p.kind==="Lifetime")result.push(p);
    else types.push(p);
  }
  for(const p of types)result.push(p);
  return result;
}
export class Generics {
  constructor(readonly params:readonly GenericParam[]=[],readonly predicates:readonly string[]=[]){}
  lifetimes(){return new Lifetimes(this.params);}
  split_for_impl(){
    return {impl_generics:this.params,ty_generics:new GenericArguments(this.params),where_clause:this.predicates};
  }
}
export class AttrPath {
  constructor(readonly name:string){}
  is_ident(name:string){return this.name===name;}
  get_ident(){return this.name.includes("::")?null:this.name;}
}
const invalidMeta=Symbol();
class MetaValue {
  constructor(private tokens:string){}
  parse(){return this.tokens;}
}
export class NestedMeta {
  readonly path:AttrPath;
  private consumed=false;
  constructor(name:string,readonly tokens?:string,readonly children?:readonly NestedMeta[]){this.path=new AttrPath(name);}
  parse_nested_meta(f:(nested:NestedMeta)=>void){
    if(!this.children)throw invalidMeta;
    this.consumed=true;
    for(const child of this.children){
      const value=new NestedMeta(child.path.name,child.tokens,child.children);
      f(value);
      if(!value.done())throw invalidMeta;
    }
  }
  value(){
    if(this.tokens===undefined)throw invalidMeta;
    this.consumed=true;
    return new MetaValue(this.tokens);
  }
  // A callback that didn't consume the tokens after a key leaves the
  // cursor at that key. Parsing cannot continue at the next comma.
  done(){return this.tokens===undefined&&this.children===undefined||this.consumed;}
}
export class Attribute {
  constructor(readonly name:string,readonly meta:readonly NestedMeta[]=[]){}
  path(){return new AttrPath(this.name);}
  parse_nested_meta(f:(nested:NestedMeta)=>void){
    try{
      for(const x of this.meta){
        const nested=new NestedMeta(x.path.name,x.tokens,x.children);
        f(nested);
        if(!nested.done())return false;
      }
      return true;
    }catch(e){if(e===invalidMeta)return false;throw e;}
  }
}
export class Attributes {
  constructor(readonly items:readonly Attribute[]=[]){}
  iter(){return this;}
  for_each(f:(a:Attribute)=>void){for(const a of this.items)f(a);}
}
export class Field {
  // referenced contains only type parameters reached through this field.
  constructor(readonly ident:string,readonly referenced:readonly string[]=[],readonly attrs=new Attributes(),readonly ty="",
    readonly typeSpan=new Span(0,0),readonly nameSpan:Span|null=null){}
  // The adapter receives the configured, outermost type. Parenthesized
  // references remain syn::Type::Paren, as in syn.
  is_reference(){return this.ty.startsWith("&");}
}
export class Variant {
  constructor(readonly ident:string,readonly kind:"Named"|"Unnamed"|"Unit",readonly fields:readonly Field[]=[]){
    if(kind==="Unit"&&fields.length)throw SyntaxError("fields in unit variant");
  }
}
export class DeriveInput {
  readonly data:{kind:Data;variants:readonly Variant[];fields:Variant;union_token:Span};
  constructor(readonly ident:string,kind:Data,readonly variants:readonly Variant[],readonly generics=new Generics(),span=new Span(0,0)){
    this.data={kind,variants,fields:variants[0],union_token:span};
    if(kind===Data.Struct&&(variants.length!==1||variants[0].ident!==ident))throw SyntaxError("invalid struct");
  }
}
export class BindingInfo implements ToTokens {
  style=BindStyle.Ref;
  constructor(readonly index:number,private field:Field){}
  ast(){return this.field;}
  to_token_stream(){return "__binding_"+this.index;}
  pat(){
    const prefix=this.style===BindStyle.Ref?"ref ":this.style===BindStyle.RefMut?"ref mut ":this.style===BindStyle.MoveMut?"mut ":"";
    return prefix+this.to_token_stream();
  }
}
export class VariantInfo {
  private active:BindingInfo[]=[];
  constructor(private variant:Variant,private prefix:string){
    for(const field of variant.fields)this.active.push(new BindingInfo(this.active.length,field));
  }
  bindings(){return this.active;}
  filter(f:(b:BindingInfo)=>boolean){
    const selected:BindingInfo[]=[];
    for(const b of this.active)if(f(b))selected.push(b);
    this.active=selected;
  }
  private path(){return this.prefix+this.variant.ident;}
  pat(){
    const v=this.variant;
    if(v.kind==="Unit")return this.path();
    let at=0,result=this.path()+(v.kind==="Named"?"{":"(");
    for(const b of this.active){
      if(v.kind==="Named")result+=b.ast().ident+": ";
      else while(at<b.index){result+="_,";at++;}
      result+=b.pat()+",";at++;
    }
    if(at!==v.fields.length)result+="..";
    return result+(v.kind==="Named"?"}":")");
  }
  construct(f:(field:Field,index:number)=>TokenStream|Spanned){
    const v=this.variant;
    if(v.kind==="Unit")return this.path();
    let result=this.path()+(v.kind==="Named"?"{":"(");
    for(let i=0;i<v.fields.length;i++){
      const field=v.fields[i];
      if(v.kind==="Named")result+=field.ident+": ";
      result+=String(f(field,i))+",";
    }
    return result+(v.kind==="Named"?"}":")");
  }
  each(f:(b:BindingInfo)=>TokenStream){
    let body="";
    for(const b of this.active)body+="{"+f(b)+"}";
    return this.pat()+"=>{"+body+"}";
  }
}
export class Impl {
  constructor(readonly params:GenericParam[],readonly trait:string,readonly predicates:string[],readonly body:string,readonly prefix=""){}
}

export class Structure {
  private cases:VariantInfo[]=[];
  variants():readonly VariantInfo[]{return this.cases;}
  private extra:GenericParam[]=[];
  private bounds:AddBounds|undefined;
  constructor(private input:DeriveInput){
    const prefix=input.data.kind===Data.Enum?input.ident+"::":"";
    for(const variant of input.variants)this.cases.push(new VariantInfo(variant,prefix));
  }
  ast(){return this.input;}
  filter(f:(x:BindingInfo)=>boolean){
    for(const v of this.cases)v.filter(f);
    return this;
  }
  add_bounds(mode:AddBounds){
    this.bounds=mode;
    return this;
  }
  bind_with(f:(x:BindingInfo)=>BindStyle){
    for(const v of this.cases)for(const b of v.bindings())b.style=f(b);
    return this;
  }
  add_impl_generic(param:string){
    if(param.startsWith("'"))this.extra.push(new GenericParam("Lifetime",parse_quote(param)));
    else{
      const idx=param.indexOf(":");
      if(idx<=0||idx+1===param.length)throw SyntaxError("expected a bounded type parameter");
      this.extra.push(new GenericParam("Type",format_ident(param.slice(0,idx).trim()),param));
    }
    return this;
  }
  each(f:(x:BindingInfo)=>TokenStream){
    let result="";
    for(const v of this.cases)result+=v.each(f);
    return result;
  }
  each_variant(f:(v:VariantInfo)=>TokenStream){
    let result="";
    for(const v of this.cases)result+=v.pat()+"=>{"+f(v)+"}";
    return result;
  }
  private emit(spec:Impl,gen:boolean){
    const g=this.input.generics;
    const params:GenericParam[]=[];
    if(gen)for(const p of spec.params)params.push(p);
    for(const p of g.params)params.push(p);
    if(!gen)for(const p of this.extra)params.push(p);
    let generic="";
    const names=new Set<string>();
    for(const p of ordered(params)){
      if(names.has(p.name))return '::core::compile_error!("conflicting generic parameter");';
      names.add(p.name);
      generic+=(generic?",":"")+p.declaration;
    }
    const predicate:string[]=[],seen=new Set<string>();
    for(const p of spec.predicates)predicate.push(p);
    for(const p of g.predicates)predicate.push(p);
    for(const v of this.cases)for(const b of v.bindings()){
      const field=b.ast();
      if(this.bounds!==AddBounds.Generics&&field.referenced.length){
        if(!field.ty)throw SyntaxError("missing field type");
        if(!seen.has(field.ty)){
          seen.add(field.ty);predicate.push(field.ty+": "+spec.trait);
        }
      }
      if(this.bounds!==AddBounds.Fields)for(const name of field.referenced){
        if(!seen.has(name)){seen.add(name);predicate.push(name+": "+spec.trait);}
      }
    }
    let result=spec.prefix;
    if(!gen&&!spec.trait.startsWith("::"))result+="extern crate "+spec.trait.split("::")[0]+";";
    result+="impl"+(generic?"<"+generic+">":"")+" "+spec.trait+" for "+this.input.ident;
    result+=new GenericArguments(g.params).to_token_stream();
    if(predicate.length)result+=" where "+predicate.join(",");
    return result+"{"+spec.body+"}";
  }
  bound_impl(bound:TokenStream,body:TokenStream){
    return "const _:()={"+this.emit(new Impl([],bound,[],body),false)+"};";
  }
  gen_impl(specs:readonly Impl[]){
    let result="";
    for(const spec of specs)result+=this.emit(spec,true);
    return "const _:()={"+result+"};";
  }
}

export const synstructure={AddBounds,BindStyle};
export const syn={Data};
export declare namespace synstructure {
  type Structure=import("./host-syn").Structure;
  type BindingInfo=import("./host-syn").BindingInfo;
}
export declare namespace syn {
  type Field=import("./host-syn").Field;
  type Attributes=import("./host-syn").Attributes;
  type GenericParam=string;
  type Lifetime=string;
  type AngleBracketedGenericArguments=GenericArguments;
}
export function Ok(_:undefined){}
class TokenOption {
  constructor(private tokens:string|null){}
  unwrap_or(other:string){return this.tokens??other;}
}
export const None=new TokenOption(null);
export function Some(tokens:string){return new TokenOption(tokens);}

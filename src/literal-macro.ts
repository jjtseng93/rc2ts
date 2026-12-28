// Typed single-literal proc macros: syn's parse arm, a record built from
// literal accessors and a quoting method. Do not infer macro APIs by name.
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {checks,diagnosticError} from "./message-validation";
import type {Row} from "./item-syntax";
import {implementations} from "./receiver-inputs";
import {decl,members} from "./receiver-types";
import type {RecordScope,RecordIndex,RecordBinding} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {typeName} from "./record-fields";
import {checkSimilarity} from "./similarity";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";

function singleLiteral(s:RecordScope){
  const lit=s.find(["LitStr"]),parse=s.find(["parse_macro_input"]);
  need(s.find(["proc_macro","TokenStream"])?.external==="proc_macro::TokenStream"&&
    lit?.name==="LitStr"&&lit.owner.id==="syn::lit"&&lit.owner.registry?.startsWith("syn-")&&
    parse?.kind==="macro"&&parse.owner.id==="syn::parse_macro_input"&&parse.name==="parse_macro_input"&&
    lit.owner.registry===parse.owner.registry,"literal parser dependencies");
  const data=lit.owner.packageTokens?.(),rules=parse.owner.packageTokens?.();
  function match(tokens:Row|undefined,input:string){
    const pattern=rustTokens(input);
    need(tokens?.some((t,i)=>t===pattern[0]&&pattern.every((v,j)=>v===tokens[i+j])),input);
  }
  match(data,"pub struct LitStr { repr:Box<LitRepr>, }");
  match(data,"pub fn span(&self)->Span{self.repr.token.span()}");
  match(data,"pub fn value(&self)->String{let repr=self.repr.token.to_string();let (value,_suffix)=value::parse_lit_str(&repr).unwrap();String::from(value)}");
  match(data,'impl Parse for LitStr {fn parse(input:ParseStream)->Result<Self>{let head=input.fork();match input.parse(){'+
    'Ok(Lit::Str(lit))=>Ok(lit),_=>Err(head.error("expected string literal")),}}}');
  match(rules,'($tokenstream:ident as $ty:ty)=>{match $crate::parse::<$ty>($tokenstream){'+
    '$crate::__private::Ok(data)=>data,$crate::__private::Err(err)=>{return $crate::__private::TokenStream::from(err.to_compile_error());}}};');
}

function message(ctx:RecordIndex,b:RecordBinding,a:Capture){
  const s=b.owner,d=decl(b);
  const imports=["use proc_macro2::{Span,TokenStream};","use quote::quote;"];
  for(const text of imports)signature(s,text);
  for(const name of ["Span","TokenStream","quote"]){
    const found=s.find([name]),pkg=name==="quote"?"quote":"proc-macro2";
    need(found?.name===name&&found.owner.id===pkg.replace("-","_")&&found.owner.registry?.startsWith(pkg+"-"),"quoting dependency");
  }
  const err=binding(s,"span_err","fn");
  const use="use crate::"+err.owner.id.split("::").slice(1).join("::")+"::span_err;";
  signature(s,use);
  need(s.prelude("String")&&s.prelude("Some")&&s.primitive("str")&&d.attrs.length===1&&d.attrs[0].join("")==="derive(Clone)","message fields");
  const struct=d.row.slice(d.start);
  requireShape(struct,"struct @record{pub @attr:Span,pub @span:Span,pub @field:String,}",a);
  const methods=[...implementations(b)].filter(v=>!v.trait.length&&v.row.slice(0,v.open).join("")==="impl"+b.name)
    .flatMap(v=>[...members(v.row,v.open)]);
  function member(name:string){
    const [m,...rest]=methods.filter(t=>t.row[t.start+1]===name);
    need(m&&!rest.length&&!m.attrs.length,"message method "+name);
    return m;
  }
  const output=member(a.quote),emit=output.row.slice(output.start);
  need(output.vis==="crate","quoting method visibility");
  requireShape(emit,"fn @quote(&self)->TokenStream{let @local=&self.@field;self.@verify();"+
    "quote!{rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#@local))}}",a);
  const verify=member(a.verify);
  requireShape(verify.row,"fn @verify(&self){@style(self.@span,&self.@field);@layout(self.@attr,self.@span,&self.@field);}",a);
  const validation=checks(s,a);
  const spec=diagnosticError(ctx,s);
  const source=[...imports,use,"pub(crate)",...struct,"impl",a.record,"{pub(crate)",...emit,...verify.row,"}",...validation.source].join(" ");
  const {attr,span,field,record,local}=a;
  const ts=[
    'import { Span, TokenStream, quote, quoted, format, str } from "@rc2ts/host";',
    'import { span_err } from '+JSON.stringify(spec)+';',
    '',
    'export interface '+record+' {',
    '    '+attr+': Span,',
    '    '+span+': Span,',
    '    '+field+': string,',
    '}',
    'export function '+record+'({ '+[attr,span,field].join(", ")+' }: '+record+') {',
    '    return {',
    '        '+[attr,span,field].join(", ")+',',
    '        '+a.quote+'(): TokenStream {',
    '            let '+local+' = this.'+field+';',
    '            this.'+a.verify+'();',
    '            return quote("rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(" + quoted('+local+') + "))");',
    '        },',
    '        '+a.verify+'() {',
    '            '+a.style+'(this.'+span+', this.'+field+');',
    '            '+a.layout+'(this.'+attr+', this.'+span+', this.'+field+');',
    '        }',
    '    };',
    '}','',...validation.code,""
  ].join("\n");
  checkSimilarity(s.id+"::"+record,source,ts);
  return ctx.provide(s,record,ts);
}

export function literalMacro(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("parse_macro_input")||!tokens.includes("LitStr")||!tokens.includes("TokenStream"))return;
  const header:Row=[],r:Row=[];
  for(const t of tokens){
    if(t.startsWith("//"))header.push(t);
    else r.push(t);
  }
  const end=r.indexOf(";",r.indexOf(";")+1);
  const a=shape(r.slice(end+1),'pub(crate) fn @entry(@input:proc_macro::TokenStream)->proc_macro::TokenStream{'+
    'let @lit=parse_macro_input!(@input as LitStr);let @value=@record{ @attr:@lit.span(),@span:@lit.span(),@field:@lit.value() };'+
    '@value.@quote().into()}');
  if(!a||r.slice(0,r.indexOf(";")+1).join("")!=="usesyn::{LitStr,parse_macro_input};")return;
  const ctx=index(),s=ctx.scope,b=binding(s,a.record,"struct");
  const path="usecrate::"+[...b.owner.id.split("::").slice(1),b.name].join("::")+";";
  need(r.slice(r.indexOf(";")+1,end+1).join("")===path&&b.owner.id.split("::")[0]===s.id.split("::")[0],"local message import");
  const keys=["LitStr","parse_macro_input","proc_macro",a.entry,a.input,a.lit,a.value,a.record];
  need(new Set(keys).size===keys.length&&keys.every(key=>typeName(key)===key),"shadowed literal dependency");
  singleLiteral(s);
  const spec=message(ctx,b,a);
  return [...header,'import { LitStr, parse_macro_input, proc_macro } from "@rc2ts/host";',
    'import { '+a.record+' } from '+JSON.stringify(spec)+';','',
    'export function '+a.entry+'('+a.input+': proc_macro.TokenStream): proc_macro.TokenStream {',
    '    let '+a.lit+' = parse_macro_input('+a.input+', LitStr);',
    '    if ('+a.lit+' instanceof proc_macro.TokenStream) return '+a.lit+'.into();',
    '    let '+a.value+' = '+a.record+'({ '+a.attr+': '+a.lit+'.span(), '+a.span+': '+a.lit+'.span(), '+a.field+': '+a.lit+'.value() });',
    '    return '+a.value+'.'+a.quote+'().into();',
    '}',''].join("\n");
}

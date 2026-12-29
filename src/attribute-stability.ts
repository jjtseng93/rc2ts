// Check the exported gate macro and its consumer against the same features.
// The original macro checks the generated method, not the stable API table.
import {bind,inside,print,read} from "./choice-head";
import {definition,sections} from "./expansion-bridge";
import {featureDiagnostic} from "./feature-diagnostic";
import {featureSite} from "./feature-gates";
import {featureSymbol} from "./feature-issues";
import {matchArms,parts} from "./fragment";
import {signature,variantTags} from "./lint-handler";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {localModule} from "./scalar-cursor";
import {need} from "./traversal-model";

const q=JSON.stringify;
export function attributeStability(t:string[],source:string,get:()=>RecordIndex){
  if(!["feature_err","AttributeStability","ShouldEmit","macro_rules"].every(k=>t.includes(k)))return;
  const ctx=get(),s=ctx.scope,m=sections(t);
  read(m.imports,`use rustc_attr_ir::AttrPath; use rustc_feature::AttributeStability;
    use rustc_session::diagnostics::feature_err; use rustc_span::{Span,sym}; use crate::{AttributeParser,ShouldEmit};`);
  need(m.items.length===2,"unexpected attribute stability item");
  const [macro,method]=m.items;
  const h=read(macro.body,`#[macro_export] macro_rules! @macro {
    ($@feat:ident $(,$@notes:expr)*)=>{{
      _=rustc_feature::Features::$@feat;
      AttributeStability::Unstable{gate_name:rustc_span::sym::$@feat,notes:&[$($@notes),*],}
    }};
  }`);
  const a=read(method.body,`impl<'sess> AttributeParser<'sess>{
    pub fn @method(&mut self,@path:&AttrPath,@span:Span,@expected:AttributeStability,){
      if matches!(self.should_emit,ShouldEmit::Nothing{..}){return;}
      let AttributeStability::Unstable{gate_name,notes}=@expected else{return;};
      if self.features().enabled(gate_name)||@span.allows_unstable(gate_name){return;}
      let (@message,@defaults):(String,&[String])=match gate_name @@table;
      let @site=if matches!@@subset{@span}else{@path.span};
      let mut @diag=feature_err(self.sess,gate_name,@site,@message);
      if gate_name==sym::@no_suggestion{@diag.children.clear();}
      for @note in @defaults{@diag.note(@note.clone());}
      for @note in notes{@diag.note(*@note);}
      @diag.emit();
    }
  }`,h);
  const parser=definition(s,"AttributeParser","struct","rustc_attr_parsing::interface");
  const should=definition(s,"ShouldEmit","enum","rustc_attr_parsing::context");
  const attr=definition(s,"AttrPath","struct","rustc_attr_ir::attr");
  const stable=definition(s,"AttributeStability","enum","rustc_feature::builtin_attrs");
  const features=definition(s,"rustc_feature::Features","struct","rustc_feature::unstable");
  const span=definition(s,"Span","struct","rustc_span::span_encoding");
  signature(attr,"pub struct AttrPath{pub segments:Box<[Symbol]>,pub span:Span,}");
  signature(attr,"impl fmt::Display for AttrPath{fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result");
  signature(stable,"pub enum AttributeStability{Unstable{gate_name:Symbol,notes:&'static[&'static str],},Stable,}");
  signature(parser,"pub(crate) sess:&'sess Session,pub(crate) should_emit:ShouldEmit,");
  signature(parser,"pub(crate) fn features(&self)->&'sess Features");
  signature(features,"pub fn enabled(&self,feature:Symbol)->bool");
  signature(span.parent?.(),"pub fn allows_unstable(self,feature:Symbol)->bool");
  need(s.find(["rustc_span","sym"])?.owner===s.find(["sym"])?.owner&&
    parser.find(["Features"])?.owner===features&&parser.find(["ShouldEmit"])?.owner===should&&
    parser.find(["Session"])?.owner.id==="rustc_session::session"&&attr.find(["Span"])?.owner===span,
    "stability binding mismatch");
  const body=ctx.load(stable);
  need(body?.includes("Unstable: (gate_name: Symbol, notes: readonly str<\"static\">[]) => ({ tag: 0 as const, gate_name, notes })")&&
    body.includes("Stable: 1,"),"missing AttributeStability payload");
  const spec=ctx.link(stable),d=featureDiagnostic(ctx);
  const declarations=d.issues.data.names;
  const symbols=new Map<string,string>(),cases:string[]=[];
  const key=(name:string)=>{
    const value=featureSymbol(s,name);
    need(declarations.get(name)===value,"feature "+name+" missing");
    symbols.set(name,value);
    return "sym."+typeName(name);
  };
  const translate=(row:string[])=>{
    const literal=bind(row,"@@text.to_string()"),f=literal??read(row,"format!(@@text)");
    const text=stringToken(f.text[0]),slot="{"+a.path[0]+"}";
    need(text!==undefined,"attribute message");
    if(literal)return q(text);
    need(text.includes(slot)&&!/[{}]/.test(text.replaceAll(slot,"")),"attribute path format");
    return text.split(slot).map(v=>q(v)).join("+"+typeName(a.path[0])+".to_string()+");
  };
  let fallback=false;
  for(const arm of matchArms(inside(a.table))){
    need(!fallback,"unreachable attribute message");
    fallback=arm.pattern.join("")==="_";
    const label=fallback?"default":"case "+key(read(arm.pattern,"sym::@name").name[0]);
    const [msg,notes,...extra]=parts(inside(arm.value,"("));
    need(!extra.length&&notes[0]==="&","message and notes");
    const defaults=parts(inside(notes.slice(1),"[")).map(translate);
    cases.push("        "+label+": "+typeName(a.message[0])+"="+translate(msg)+";"+
      defaults.map(note=>" "+typeName(a.defaults[0])+".push("+note+");").join("")+" break");
  }
  need(fallback,"missing default message");
  const subset=read(inside(a.subset,"("),"gate_name,@@@gates");
  const guard=parts(subset.gates,"|").map(p=>"gate_name==="+key(read(p,"sym::@name").name[0])).join(" || ");
  key(a.no_suggestion[0]);
  const flags=[...declarations].map(([name,value])=>{need(name===value,"renamed feature symbol "+name);return q(name);});
  ctx.provide(s,"api",`export {AttributeStability} from "${spec}";
export {Location} from "@rc2ts/host";
export {feature_err} from "${d.path}";
export type Feature=${flags.join("|")};
export const sym=${JSON.stringify(Object.fromEntries(symbols),null,4)} as const;
${variantTags(should,"ShouldEmit")}
export type Span=import("types/rustc_span").Span & {allows_unstable(feature:string):boolean};
export interface AttrPath{span:Span;to_string():string}
export interface AttributeParser {
    should_emit:ShouldEmit;
    features():{enabled(feature:string):boolean};
    sess:import("${d.api}").Session;
}
`);
  return [...m.header,'import {AttrPath,AttributeStability,feature_err,Span,sym,AttributeParser,ShouldEmit,Location,Feature} from "'+localModule(s,"api")+'";',
    ...macro.docs,...macro.comments,print(a,`export function @macro(@feat:Feature,...@notes:string[]){
    return AttributeStability.Unstable(@feat,@notes)
}`),
    ...method.docs,...method.comments,print(a,`export function @method(
    self:AttributeParser, @path:AttrPath, @span:Span, @expected:AttributeStability,
){
    if(self.should_emit===ShouldEmit.Nothing)return
    if(typeof @expected==="number")return
    const {gate_name,notes}=@expected
    if(self.features().enabled(gate_name)||@span.allows_unstable(gate_name))return
    let @message:string
    const @defaults:string[]=[]
    switch(gate_name){`),
    ...cases,
    print(a,`    }
    let @site=${guard}?@span:@path.span
    let @diag=feature_err(self.sess,gate_name,@site,@message,${featureSite(ctx,source)})
    if(gate_name===sym.@no_suggestion){
        @diag.children.clear()
    }
    for(const @note of @defaults){
        @diag.note(@note)
    }
    for(const @note of notes){
        @diag.note(@note)
    }
    @diag.emit()
}`),
    ...m.footer,""].join("\n");
}

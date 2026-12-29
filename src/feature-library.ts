import {read,print} from "./choice-head";
import {environmentValue} from "./environment-value";
import {sections,definition} from "./expansion-bridge";
import {issueBody} from "./feature-issues";
import {binding} from "./flow-bindings";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
export function featureLibrary(t:string[],get:()=>RecordIndex){
  if(!["find_feature_issue","UnstableFeatures","allow_unstable_compiler_flag"].every(x=>t.includes(x)))return;
  const ctx=get(),s=ctx.scope,m=sections(t);
  need(!m.imports.length&&m.items.length===17,"feature library declarations");
  const rows=m.items.map(k=>k.body);
  read(rows.slice(0,6).flat(),`mod accepted;mod builtin_attrs;mod removed;mod unstable;
    use std::num::NonZero;use rustc_span::Symbol;`);
  read(rows[6],`#[derive(Debug,Clone)]pub struct Feature{
    pub name:Symbol,pub since:&'static str,issue:Option<NonZero<u32>>,
  }`);
  const choice=read(rows[7],`#[derive(Clone,Debug,Hash,PartialEq,Eq)]pub enum UnstableFeatures{
    Disallow,Allow,Cheat,@variant{allowed_flags:Vec<String>,},
  }`);
  definition(s,"Symbol","struct","rustc_span::symbol");
  need(s.find(["std","env","var"])?.external==="std::env::var","feature environment");
  const env=environmentValue(ctx,binding(s,"UnstableFeatures","enum"),"from_environment_value");
  need(choice.variant[0]===env.choice.payload,"feature variant");
  read(rows[8],"impl UnstableFeatures @@block");
  const start=t.indexOf("impl")+2;
  const fns=sections(t.slice(start+1,groupEnd(t,start)-1));
  need(!fns.imports.length&&fns.items.length===4,"feature methods");
  const [pub,parser,allow,nightly]=fns.items.map(k=>k.body);
  need(parser.join(" ")===env.fn.join(" "),"injected environment signature");
  const a=read(pub,`pub fn @method(@krate:Option<&str>)->Self{
    Self::from_environment_value(@krate,std::env::var(@@key))
  }`);
  need(/^"[a-zA-Z_][a-zA-Z_0-9]*"$/.test(a.key[0]),"feature environment key");
  const pattern=`UnstableFeatures::Allow|UnstableFeatures::Cheat=>true,`;
  const fallback=`UnstableFeatures::Disallow|UnstableFeatures::@variant{..}=>false,`;
  const v={variant:[env.choice.payload]};
  const b=read(allow,`pub fn @method(&self,@flag:&str)->bool{
    match self{
      ${pattern}
      UnstableFeatures::@variant{allowed_flags}if allowed_flags.iter().any(|@item|@item==@flag)=>{true}
      ${fallback}
    }
  }`,v);
  const c=read(nightly,`pub fn @method(&self)->bool{match *self{${pattern}${fallback}}}`,v);
  const issues=issueBody(ctx,s);
  need(issues.rows.every((row,i)=>row.join(" ")===rows[[9,11,12][i]].join(" ")),"feature lookup declarations");
  read(rows[10],`const fn to_nonzero(@n:Option<u32>)->Option<NonZero<u32>>{
    match @n{None=>None,Some(@inner)=>NonZero::new(@inner),}
  }`);
  read(rows.slice(13).flat(),`pub use accepted::ACCEPTED_LANG_FEATURES;
    pub use builtin_attrs::{AttributeStability,BUILTIN_ATTRIBUTE_SET,BUILTIN_ATTRIBUTES,GatedCfg,find_gated_cfg,is_builtin_attr_name,};
    pub use removed::REMOVED_LANG_FEATURES;
    pub use unstable::{DEPENDENT_FEATURES,DependentFeature,EnabledLangFeature,EnabledLibFeature,Features,
      INCOMPATIBLE_FEATURES,TRACK_FEATURE,UNSTABLE_LANG_FEATURES,};`);
  const builtin=s.child("builtin_attrs");
  need(builtin&&ctx.load(builtin),"built-in attribute table");
  ctx.link(builtin);
  ctx.provide(s,"api",`export {Option,None,Vec,option_env,panic,type bool,NonZero,type Symbol,type u32} from "@rc2ts/compat";
export {VarError,type Result,type String} from "@rc2ts/host";
import {str as text} from "@rc2ts/host";
export type str<L=unknown>=import("@rc2ts/compat").str<L>;
export const str=text;
export {ACCEPTED_LANG_FEATURES} from "./accepted";
export {REMOVED_LANG_FEATURES} from "./removed";
export {UNSTABLE_LANG_FEATURES} from "./unstable";
import {env,Err,Ok,VarError,type Result} from "@rc2ts/host";
export const std={env:{var(key:string):Result<string,VarError>{
    const value=env.var(key);
    return value===undefined?Err(VarError.NotPresent):value.isWellFormed()?Ok(value):Err(VarError.NotUnicode);
}}};
`);
  const name=env.choice.payload,guard="UnstableFeatures.as"+name;
  const yes="        if(self===UnstableFeatures.Allow||self===UnstableFeatures.Cheat)return true";
  const no=`        if(self===UnstableFeatures.Disallow||${guard}(self))return false
        throw Error()`;
  const docs=(idx:number)=>m.items[idx].docs;
  const method=(idx:number)=>fns.items[idx].docs.map(k=>"    "+k);
  return [
    ...m.items.slice(0,6).flatMap(i=>i.docs),
    'import {Option,str,None,VarError,Result,String,option_env,Vec,std,bool,NonZero,Symbol,u32,panic,ACCEPTED_LANG_FEATURES,REMOVED_LANG_FEATURES,UNSTABLE_LANG_FEATURES} from "./lib.api";',
    ...docs(6),'export interface Feature {','    name:Symbol,',...m.items[6].comments.map(k=>"    "+k),
    '    since:str<"static">,','    issue:Option<NonZero<u32>>,','}',
    ...docs(7),env.declaration,'export namespace UnstableFeatures {',env.values,"",
    `    export function as${name}(self:UnstableFeatures){return typeof self==="object"?self:None}`,
    ...method(0),print(a,`    export function @method(@krate:Option<str>):UnstableFeatures{
        return UnstableFeatures.from_environment_value(@krate,std.env.var(${a.key[0]}))
    }`),
    env.body,
    ...method(2),print(b,`    export function @method(self:UnstableFeatures,@flag:str):bool{
${yes}
        const v=${guard}(self)
        if(v){
            const {allowed_flags}=v
            if(allowed_flags.some(@item=>@item===@flag))return true
        }
${no}
    }`),
    ...method(3),print(c,`    export function @method(self:UnstableFeatures):bool{
${yes}
${no}
    }`),"}",
    ...docs(9),...m.items[9].comments,issues.code,...m.items[10].comments,
    ...docs(13),'export {ACCEPTED_LANG_FEATURES}',
    ...docs(14),'export {AttributeStability, BUILTIN_ATTRIBUTE_SET, BUILTIN_ATTRIBUTES, type GatedCfg, find_gated_cfg, is_builtin_attr_name} from "./builtin_attrs"',
    ...docs(15),'export {REMOVED_LANG_FEATURES}',
    ...docs(16),'export {DEPENDENT_FEATURES,DependentFeature,type EnabledLangFeature,type EnabledLibFeature,Features,INCOMPATIBLE_FEATURES, TRACK_FEATURE, UNSTABLE_LANG_FEATURES} from "./unstable"',
    ...m.footer,""
  ].join("\n");
}

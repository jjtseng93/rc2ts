// Translate exhaustive, data-free and payload-ignoring availability matches
// using the row discriminants of the same translated ABI definition.
import {read,inside,print} from "./choice-head";
import {tableSource} from "./enum-parse-table";
import {featureDiagnostic} from "./feature-diagnostic";
import {featureSymbol} from "./feature-issues";
import {binding} from "./flow-bindings";
import {matchArms,parts} from "./fragment";
import {definition,sections} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {requireShape} from "./record-repetitions";
import type {RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {localModule} from "./scalar-cursor";
import {need} from "./traversal-model";

const q=JSON.stringify;
export function featureSite(ctx:RecordIndex,source:string){
  const offsets:number[]=[],tokens=rustTokens(source,false,offsets);
  const calls=tokens.flatMap((t,i)=>t==="feature_err"&&tokens[i+1]==="("? [i]:[]);
  need(calls.length===1&&ctx.sourcePath,"ambiguous feature error site");
  const lines=source.slice(0,offsets[calls[0]]).split("\n");
  return "Location.caller("+q(ctx.sourcePath)+","+lines.length+","+(Array.from(lines.at(-1)!).length+1)+")";
}
export function featureGates(t:string[],source:string,get:()=>RecordIndex){
  if(!["feature_err","ExternAbi","ALL_VARIANTS"].every(k=>t.includes(k)))return;
  const ctx=get(),s=ctx.scope,m=sections(t);
  read(m.imports,`use std::fmt; use rustc_abi::ExternAbi; use rustc_feature::Features;
    use rustc_session::Session; use rustc_session::diagnostics::feature_err;
    use rustc_span::symbol::sym; use rustc_span::{Span,Symbol};`);
  need(m.items.length===7,"ABI availability module");
  const [names,enabled,gate,err,reason,disp,stability]=m.items;
  const x=read(names.body,`pub(crate) fn @names(features:&rustc_feature::Features,span:Span)->Vec<&'static str>{
    ExternAbi::ALL_VARIANTS.into_iter().filter(|abi|@enabled(features,span,**abi).is_ok()).map(|abi|abi.as_str()).collect()
  }`);
  const n=read(stability.body,`pub fn @stability(abi:ExternAbi)->Result<(),@err>{match abi @@arms}`,x);
  requireShape(enabled.body,`pub(crate) fn @enabled(features:&rustc_feature::Features,span:Span,abi:ExternAbi,)->Result<(),@err>{
    @stability(abi).or_else(|unstable @@ @err{feature,..}|{
      if features.enabled(feature)||span.allows_unstable(feature){Ok(())}else{Err(unstable)}
    })
  }`,{enabled:n.enabled[0],stability:n.stability[0],err:n.err[0]});
  const call=read(gate.body,`pub(crate) fn @gate(sess:&Session,features:&Features,span:Span,abi:ExternAbi){
    match @enabled(features,span,abi){
      Ok(_)=>(),Err(unstable_abi)=>{
        let explain=unstable_abi.to_string();
        feature_err(sess,unstable_abi.feature,span,explain).emit();
      }
    }
  }`,n);
  const r=read(err.body,"pub struct @err{abi:ExternAbi,feature:Symbol,explain:@reason,}",call);
  read(reason.body,"enum @reason{Experimental,ImplDetail,}",r);
  const p=read(disp.body,`impl fmt::Display for @err{
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{
      let Self{abi,..}=self;
      match self.explain{
        @reason::Experimental=>{write!(f,@@experimental)}
        @reason::ImplDetail=>{write!(f,@@internal)}
      }
    }
  }`,r);
  const fmt=(k:string)=>{
    const v=stringToken(p[k][0]);
    need(v!==undefined&&v.split("{abi}").length===2&&!/[{}]/.test(v.replace("{abi}","")),"ABI display interpolation");
    return q(v.replace("{abi}","{}"));
  };
  const abi=binding(s,"ExternAbi","enum"),plan=tableSource(abi);
  const code=ctx.load(abi.owner);
  need(code?.includes("export class ExternAbi {")&&code.includes("readonly row:Row")&&
    plan.n.all==="ALL_VARIANTS"&&plan.n.text==="as_str","translated ABI rows");
  const path=ctx.link(abi.owner);
  const left=new Map(plan.arms.map(v=>[v.pattern[2],v.pattern.length>3]));
  const span=definition(s,"Span","struct","rustc_span::span_encoding");
  signature(span.parent?.(),"pub fn allows_unstable(self,feature:Symbol)->bool");
  definition(s,"Session","struct","rustc_session::session");
  definition(s,"Symbol","struct","rustc_span::symbol");
  signature(definition(s,"Features","struct","rustc_feature::unstable"),"pub fn enabled(&self,feature:Symbol)->bool");
  const d=featureDiagnostic(ctx),symbols=new Map<string,string>(),arms:string[]=[];
  for(const arm of matchArms(inside(n.arms))){
    for(const pat of parts(arm.pattern,"|")){
      const key=pat[2];
      need(left.has(key),"missing or repeated ABI "+key);
      read(pat,left.get(key)?"ExternAbi::@key{..}":"ExternAbi::@key");
      left.delete(key);
      arms.push("        case "+q(key)+":");
    }
    const body=arm.value[0]==="{"?inside(arm.value):arm.value;
    if(body[0]==="Ok"){
      read(body,"Ok(())");arms.push("            return Ok(undefined)");
    }else{
      const a=read(body,"Err(@err{abi,feature:sym::@key,explain:@reason::@why"+(body.at(-3)===","?",":"")+"})",r);
      const value=featureSymbol(s,a.key[0]);
      need(d.issues.data.names.get(a.key[0])===value&&["ImplDetail","Experimental"].includes(a.why[0]),"missing feature "+value);
      symbols.set(a.key[0],value);
      arms.push(print(a,"            return Err<@err>({abi,feature:sym.@key,explain:@reason.@why})"));
    }
  }
  need(!left.size,"non-exhaustive ABI gate");
  ctx.provide(s,"api",`export {type fmt,type Symbol,type Vec,type str,type Result,Ok,Err,write} from "@rc2ts/compat";
export {Location} from "@rc2ts/host";
export {ExternAbi} from "${path}";
export {Writer} from "${ctx.relative(abi.owner,"api")}";
export {feature_err} from "${d.path}";
export type {Session} from "${d.api}";
export type Span=import("types/rustc_span").Span & {allows_unstable(feature:string):boolean};
export interface Features{enabled(feature:string):boolean}
export const sym=${JSON.stringify(Object.fromEntries(symbols),null,4)} as const;
`);
  return [...m.header,
    'import {fmt,Writer,ExternAbi,Features,Session,feature_err,sym,Span,Symbol,Vec,str,Result,Ok,Err,write,Location} from "'+localModule(s,"api")+'";',
    ...names.docs,...names.comments,print(p,`export function @names(features:Features,span:Span):Vec<str>{
    const names:Vec<str>=[]
    for(const abi of ExternAbi.ALL_VARIANTS)
        if(@enabled(features,span,abi).ok)names.push(abi.as_str())
    return names
}`),
    ...enabled.docs,...enabled.comments,print(p,`export function @enabled(features:Features,span:Span,abi:ExternAbi):Result<void,@err>{
    let result=@stability(abi)
    if(result.ok)return result
    let unstable=result.error,{feature}=unstable
    if(features.enabled(feature)||span.allows_unstable(feature)){
        return Ok(undefined)
    }else{
        return Err(unstable)
    }
}`),
    ...gate.docs,...gate.comments,print(p,`export function @gate(sess:Session,features:Features,span:Span,abi:ExternAbi){
    let result=@enabled(features,span,abi)
    if(!result.ok){
        let unstable_abi=result.error
        let explain=display(unstable_abi)
        feature_err(sess,unstable_abi.feature,span,explain,${featureSite(ctx,source)}).emit()
    }
}`),
    ...err.docs,...err.comments,print(p,`export interface @err{
    abi:ExternAbi,
    feature:Symbol,
    explain:@reason,
}`),
    ...reason.docs,...reason.comments,print(p,"enum @reason{Experimental,ImplDetail}"),
    ...disp.docs,...disp.comments,print(p,`function display(self:@err){
    const out=new Writer()
    const result=format(self,out)
    if(!result.ok)throw result.error
    return out.out
}
function format(self:@err,f:fmt.Formatter):fmt.Result{
    let {abi}=self
    switch(self.explain){
        case @reason.Experimental:
            return write(f,${fmt("experimental")},abi.to_string())
        case @reason.ImplDetail:
            return write(f,${fmt("internal")},abi.to_string())
    }
}`),
    ...stability.docs,...stability.comments,print(p,`export function @stability(abi:ExternAbi):Result<void,@err>{
    switch(abi.row[0]){
${arms.join("\n")}
    }
}`),...m.footer,""].join("\n");
}

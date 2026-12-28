import {basename} from "node:path";
import {definition,distinct,sections} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {textDiagnosticImpls} from "./text-diagnostic-impls";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

// Runtime type tokens stand for monomorphized dictionary keys, not for the
// discriminants of the Rust values. In particular, the smaller Debug table
// cannot be indexed with a type that only has a Display implementation.
// A generic impl takes an IrPrint dictionary directly. Macro impls also
// carry a key, so their receiver must not merge with an unkeyed one.
function inputs(module:string,types:Row,strings:string){
  return `
import { debug_fmt } from "@rc2ts/collections";
import { IntoDiagArgForString } from "${strings}";
import { DiagArgValue as Arg } from "rustc_error_messages/@args";
import type { IrPrint } from "./${module}";
export namespace fmt {
 export type Formatter<L>=debug_fmt.Formatter<L>;
 export type Result=debug_fmt.Result;
 export type DiagArgValue=Arg;
 export const DiagArgValue=Arg;
 export interface IntoDiagArgBound{full_string():DiagArgValue}
 export abstract class IntoDiagArg<T=unknown>{
   declare readonly t:T;
   abstract full_string(t:T):DiagArgValue;
 }
 export type ty=${types.map(t=>JSON.stringify(t)).join("|")};
 export class Text{
   value="";
   write_str(s:string):Result{this.value+=s;return {ok:true,value:undefined}}
   full_string():DiagArgValue{return IntoDiagArgForString.full_string(this.value)}
 }
 export function debug(t:debug_fmt.Debug){
   const out=new Text();
   if(!t.debug(out).ok)throw Error("formatting error");
   return out;
 }
}
class TypedFor<T> {
 constructor(readonly interner:IrPrint<T>&{type:fmt.ty}){}
 declare readonly types:readonly fmt.ty[];
 get I(){
   if(!this.types.includes(this.interner.type))throw Error("missing IrPrint implementation");
   return this.interner
 }
}
export namespace fmt {
 export class Display<V> extends TypedFor<V>{}
 export class Debug<V> extends TypedFor<V>{}
}
export class DisplayFor<T,P extends IrPrint<T>> {
 declare readonly T:T;
 constructor(readonly interner:P){}
}
export type Interner=object;
interface View<I,T=unknown>{readonly interner?:I;readonly value?:T}
interface Display{to_string():fmt.Text}
export interface TraitRef<I> extends View<I>,Display{}
export interface ExistentialTraitRef<I> extends View<I>,Display{}
export interface Region<I> extends View<I>,Display{}
export interface AliasConst<I> extends View<I>,debug_fmt.Debug{}
export interface FnSig<I> extends View<I>,debug_fmt.Debug{}
export interface Binder<I,T> extends View<I,T>{skip_binder():T}
export interface ClosureKind{as_str():"Fn"|"FnMut"|"FnOnce"}
export interface Placeholder<I,T> extends View<I,T>{}
export interface Const<I> extends View<I>{}
export interface OutlivesClause<I,T> extends View<I,T>{}
${types.map(t=>"export const "+t+" = "+JSON.stringify(t)+";").join("\n")}
`.trimStart();
}

function bindings(s:RecordScope){
  need(s.find(["fmt"])?.external==="alloc::fmt","std formatting");
  const root="rustc_type_ir";
  const interner=definition(s,"Interner","trait",root+"::interner");
  const printer=s.find(["IrPrint"]);
  need(printer&&sameBinding(interner.find(["IrPrint"]),printer),"print trait");
  const binder=definition(s,"Binder","struct",root+"::binder");
  definition(s,"Placeholder","struct",binder.id);
  signature(binder,"pub fn skip_binder(self)->T{self.value}");
  definition(s,"Const","struct",root+"::sty::consts");
  definition(s,"Region","struct",root+"::sty");
  definition(s,"OutlivesClause","struct",root+"::predicate");
  const closure=definition(s,"ClosureKind","enum",root);
  signature(closure,`pub const fn as_str(self)->&'static str{match self{
    ClosureKind::Fn=>"Fn",ClosureKind::FnMut=>"FnMut",ClosureKind::FnOnce=>"FnOnce",}}`);
  const sig=definition(s,"FnSig","struct",root+"::ty_kind");
  signature(sig,"impl<I:Interner> fmt::Debug for FnSig<I>{");
  const alias=definition(s,"AliasConst","type",root+"::ty::alias");
  signature(alias,"pub type AliasConst<I>=Alias<I,AliasConstKind<I>>;");
  signature(alias,"#[derive_where(Clone,Copy,Hash,PartialEq,Debug;I:Interner,K)]");
  return interner;
}

function registrations(row:Row,name:string,s:RecordScope,interner:RecordScope){
  need(row[0]===name&&row[1]==="!"&&row[2]==="("&&row.at(-2)===")"&&row.at(-1)===";","formatter invocation");
  const list=parts(row.slice(3,-2)).map(part=>{
    const t=part[0],b=s.find(part);
    need(part.length===1&&b&&b.owner.local&&["struct","type","enum"].includes(b.kind)&&
      sameBinding(interner.find(["ty",t]),b),"printable type "+t);
    signature(interner,"+ IrPrint<ty::"+t+"<Self>>");
    return t;
  });
  distinct(list);
  need(list.length,"empty formatting rule");
  return list;
}

export function traitPrint(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["IrPrint","print_debug","macro_rules","full_string","skip_binder"].every(t=>tokens.includes(t)))return;
  const ctx=resolve.recordIndex(),s=ctx.scope,module=basename(s.file,".rs"),interner=bindings(s);
  distinct([module]);
  const {items,imports,header,footer}=sections(tokens),trait=items[0],nested=items.at(-1)!;
  need(items.length>=7&&shape(trait.body,`pub trait IrPrint<T>{
    fn print(t:&T,fmt:&mut fmt::Formatter<'_>)->fmt::Result;
    fn print_debug(t:&T,fmt:&mut fmt::Formatter<'_>)->fmt::Result;}`),"print trait methods");
  const names:Row=[],calls:Row[]=[],macros:Row=[];
  for(const [i,kind] of ["Display","Debug"].entries()){
    const method=i?"print_debug":"print",rule=items[i+1],a:Capture={};
    requireShape(rule.body,`macro_rules! @name{($($@ty:ident),+ $(,)?)=>{
      $(impl<I:Interner> fmt::${kind} for $@ty<I>{
        fn fmt(&self,fmt:&mut fmt::Formatter<'_>)->fmt::Result{
          <I as IrPrint<$@ty<I>>>::${method}(self,fmt)}})*}}`,a);
    const list=registrations(items[i+3].body,a.name,s,interner);
    names.push(a.name);calls.push(list);
    distinct([a.ty,"fmt","V","Interner",kind+"For"]);
    macros.push(...rule.docs,...rule.comments,`function ${a.name}(...${a.ty}: fmt.ty[]) {
    return class impl<I extends Interner, V> extends fmt.${kind}<V> {
        readonly types = ${a.ty};
        fmt(self: V, fmt: fmt.Formatter<'_'>): fmt.Result {
            return this.I.${method}(self, fmt)
        }
    }
}`,"");
  }
  const [display,debug]=calls;
  need(debug.every(t=>display.includes(t))&&["TraitRef","ExistentialTraitRef"].every(t=>display.includes(t)),"printer set");
  const fixed=["Binder","Const","Region","Placeholder","OutlivesClause"];
  const group=parts(imports.slice(imports.lastIndexOf("{")+1,-2)).map(t=>t[0]);
  need(shape(imports,"use std::fmt;use crate::{AliasConst,ClosureKind};use crate::{"+group.join(",")+",};")&&
    [...display,...fixed,"Interner"].sort().join()===[...group].sort().join(),"formatter imports");
  distinct([...names,...group,"fmt","DisplayFor","IrPrint","AliasConst","ClosureKind","Display","Debug"]);
  const lines=[...header,"import { fmt, DisplayFor, AliasConst, ClosureKind,",
    "    "+group.join(", ")+",",' } from "./'+module+'.types";',"",...trait.docs,...trait.comments,
    "export interface IrPrint<T> {","    print(t: T, fmt: fmt.Formatter<'_'>): fmt.Result;",
    "    print_debug(t: T, fmt: fmt.Formatter<'_'>): fmt.Result;","}","",...macros];
  for(const [i,kind] of ["Display","Debug"].entries()){
    const call=items[i+3];
    lines.push(...call.docs,...call.comments,"export const "+kind+" = "+names[i]+"(","    "+calls[i].join(",\n    ")+",",");","");
  }
  const pending=new Set(fixed);
  for(const {body,docs,comments} of items.slice(5,-1)){
    const name=body[body.indexOf("for")+1],param=["Binder","Placeholder","OutlivesClause"].includes(name)?", T":"";
    const kind=name+"<I"+param+">";
    need(pending.delete(name)&&shape(body,`impl<I:Interner${param}> fmt::Display for ${kind} where I:IrPrint<${kind}>,{
      fn fmt(&self,fmt:&mut fmt::Formatter<'_>)->fmt::Result{<I as IrPrint<${kind}>>::print(self,fmt)}}`),"explicit formatter");
    lines.push(...docs,...comments,`export class Display_${name}<I extends Interner${param}> extends DisplayFor<${kind}, IrPrint<${kind}>> {
    fmt(self: this["T"], fmt: fmt.Formatter<'_'>): fmt.Result {
        return this.interner.print(self, fmt)
    }
}`,"");
  }
  const mod=nested.body;
  need(!pending.size&&mod[0]==="mod"&&mod[2]==="{"&&mod.at(-1)==="}","diagnostic module");
  const diag=sections(mod.slice(3,-1));
  need(shape(diag.imports,"use rustc_error_messages::{DiagArgValue,IntoDiagArg};use super::*;"),"diagnostic traits");
  distinct([...names,...group,mod[1],"fmt","Display","Debug","IrPrint","IntoDiagArg","DiagArgValue"]);
  lines.push(...nested.docs,...nested.comments,"export namespace "+mod[1]+" {",
    "    import DiagArgValue = fmt.DiagArgValue;","    import IntoDiagArg = fmt.IntoDiagArg;","");
  const required=new Set(["TraitRef","ExistentialTraitRef","Region","AliasConst","FnSig","Binder","ClosureKind"]);
  for(const {body} of diag.items){
    const name=body[body.indexOf("for")+1],binder=name==="Binder",closure=name==="ClosureKind",region=name==="Region";
    const kind=closure?name:name+(binder?"<I, T>":"<I>");
    const rs=closure?"":"<I:Interner"+(binder?",T:IntoDiagArg":region?"+IrPrint<Region<I>>":"")+">";
    const ts=closure?"":"<I extends Interner"+(binder?", T extends fmt.IntoDiagArgBound":region?" & IrPrint<Region<I>>":"")+">";
    const debug=name==="AliasConst"||name==="FnSig";
    const src=closure?"DiagArgValue::Str(self.as_str().into())":debug?'format!("{self:?}").full_string()':
      binder?"self.skip_binder().full_string()":"self.to_string().full_string()";
    need(required.delete(name)&&shape(body,`impl${rs} IntoDiagArg for ${kind}{fn full_string(self)->DiagArgValue{${src}}}`),"diagnostic conversion "+name);
    const dst=closure?"DiagArgValue.Str(self.as_str())":debug?"fmt.debug(self).full_string()":src;
    lines.push(`    export class impl${name}${ts} extends IntoDiagArg<${kind}> {
        full_string(self: this["t"]): DiagArgValue {
            return ${dst}
        }
    }`,"");
  }
  need(!required.size,"missing diagnostic conversion");
  ctx.provide(s,"types",inputs(module,display,textDiagnosticImpls(ctx)));
  return [...lines,"}",...footer,""].join("\n");
}

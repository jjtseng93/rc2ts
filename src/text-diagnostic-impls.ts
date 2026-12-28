import {basename,dirname} from "node:path";
import {sameBinding} from "./input-shapes";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {decl} from "./receiver-types";
import {checkSimilarity} from "./similarity";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";

// All three string views end in the same diagnostic variant. The declaration
// projection exposes only that constructor, with the verified ordinal.
export function textDiagnosticImpls(ctx:RecordIndex){
  const get=(k:string)=>ctx.scope.find(["rustc_error_messages",k]);
  const value=get("DiagArgValue"),trait=get("IntoDiagArg"),root=value?.owner,impl=root?.child("diagnostic_impls");
  need(root?.local&&root.id==="rustc_error_messages"&&value?.kind==="enum"&&trait?.owner===root&&trait.kind==="trait"&&
    impl&&sameBinding(impl.find(["DiagArgValue"]),value)&&sameBinding(impl.find(["IntoDiagArg"]),trait)&&
    impl.prelude("String")&&impl.primitive("str")&&root.find(["Cow"])?.external==="alloc::borrow::Cow"&&impl.find(["Cow"])?.external==="alloc::borrow::Cow","diagnostic input identity");
  const {row,start}=decl(value);
  need(shape(row.slice(start),"enum DiagArgValue{Str(Cow<'static,str>),Number(i32),StrListSepByAnd(Vec<Cow<'static,str>>),}"),
    "diagnostic string ordinal");
  signature(root,"fn full_string(self)->DiagArgValue;");
  const {uses,implementations}=impl.source(),cow=uses.find(t=>shape(t,"use std::borrow::Cow;"));
  const take=uses.find(t=>shape(t,"use crate::{DiagArgValue,IntoDiagArg};"));
  const rows=implementations.map(i=>i.row),index=rows.findIndex(row=>shape(row,
    "impl<'@a> IntoDiagArg for &'@a str {fn full_string(self)->DiagArgValue{self.to_string().full_string()}}"));
  need(cow&&take&&index>=0&&rows.length>=index+3&&shape(rows[index+1],
    "impl IntoDiagArg for String{fn full_string(self)->DiagArgValue{DiagArgValue::Str(Cow::Owned(self))}}")&&shape(rows[index+2],
    "impl<'@a> IntoDiagArg for Cow<'@a,str>{fn full_string(self)->DiagArgValue{DiagArgValue::Str(Cow::Owned(self.into_owned()))}}"),
    "complete borrowed, owned and Cow conversions");
  need(dirname(root.file)===dirname(impl.file),"diagnostic siblings");
  const path="./"+basename(ctx.relative(root,"args"));
  diagnosticValue(ctx,root);
  const code=[
    'import { Cow, str } from "@rc2ts/host";',
    'import { DiagArgValue, IntoDiagArg } from "'+path+'";',"",
    'export class IntoDiagArgForStr {',
    '    static full_string(self: str): DiagArgValue {',
    '        return IntoDiagArgForString.full_string(self)',
    '    }','}',"",
    'export class IntoDiagArgForString {',
    '    static full_string(self: str): DiagArgValue {',
    '        return DiagArgValue.Str(Cow.Owned(self))',
    '    }','}',"",
    'export class IntoDiagArgForCow {',
    '    static full_string(self: Cow<str>): DiagArgValue {',
    '        return DiagArgValue.Str(Cow.Owned(Cow.into_owned(self)))',
    '    }','}',""].join("\n");
  checkSimilarity(impl.id+"::String",[...cow,...take,...rows.slice(index,index+3).flat()].join(" "),code);
  return ctx.provide(impl,"String",code,root.id+"/@String");
}

export function diagnosticValue(ctx:RecordIndex,root:RecordIndex["scope"]){
  return ctx.provide(root,"args",[
    'import { variant, type Variant } from "@rc2ts/host";',
    'export type DiagArgValue=Variant<{Str:[string]}>;',
    'export interface IntoDiagArg<T>{full_string(self:T):DiagArgValue}',
    'export const DiagArgValue={Str(data:string):DiagArgValue{return variant("Str",data,null,null);}};',""].join("\n"));
}

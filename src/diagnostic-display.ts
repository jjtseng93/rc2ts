// Display-based diagnostic inputs keep their source types. In particular,
// NonZero<u32> is printed as a string, unlike u32's numeric conversion.
import {definition} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {groupEnd,rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {DiagnosticProjection} from "./diagnostic-schema";

const q=JSON.stringify;
export function displayImpl(scope:RecordScope,convert:RecordScope|undefined,ty:string){
  signature(convert,"macro_rules! into_diag_arg_using_display { ($($ty:ty),+ $(,)?)=>{ $(impl $crate::IntoDiagArg for $ty{fn full_string(self)->$crate::DiagArgValue{self.to_string().full_string()}})+ } }");
  const name="into_diag_arg_using_display",body=scope.source().tokens,expected=rustTokens(ty);
  need(convert&&(scope===convert||scope.macro([name])?.owner===convert),"unverified Display macro");
  let count=0;
  for(let i=0;i<body.length;i++){
    if(["(","[","{"].includes(body[i]))i=groupEnd(body,i)-1;
    else if(body[i]===name&&body[i-1]!=="::"&&body[i+1]==="!"&&body[i+2]==="("){
      for(const part of parts(body.slice(i+3,groupEnd(body,i+2)-1)))
        if(part.length===expected.length&&part.every((t,j)=>t===expected[j]))count++;
    }
  }
  need(count===1,"missing or repeated Display conversion for "+ty);
}

// Use the actual target_spec_enum! description, not the variant spelling
// or the enum's ordinal. Defaults are metadata, and do not alter Display.
function targetDescription(ctx:RecordIndex,spec:RecordScope,id:string){
  const t=spec.source().tokens,labels:Row=[];
  need(spec.macro(["crate","target_spec_enum"])?.owner===spec.parent?.(),"unverified target enum macro");
  signature(spec.parent?.(),"pub fn desc(&self)->&'static str{match self{$(Self::$Variant=>$string,)*}}");
  signature(spec.parent?.(),"impl std::fmt::Display for $Name{fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{f.write_str(self.desc())}}");
  for(let i=0;i<t.length;i++){
    if(["(","[","{"].includes(t[i])){i=groupEnd(t,i)-1;continue;}
    if(t[i]!=="target_spec_enum"||t[i-1]!=="::"||t[i-2]!=="crate"||t[i+1]!=="!"||t[i+2]!=="{")continue;
    const at=attributes(t,i+3).end;
    if(t[at+2]!==id)continue;
    need(!labels.length&&t[at]==="pub"&&t[at+1]==="enum"&&t[at+3]==="{","unexpected target enum "+id);
    for(const field of parts(t.slice(at+4,groupEnd(t,at+3)-1))){
      const {end}=attributes(field),variant=typeName(field[end]),value=stringToken(field[end+2]);
      need(field[end+1]==="="&&field.length===end+3&&value!==undefined,"target enum value");
      labels.push("        case "+id+"."+variant+": return "+q(value)+";");
    }
  }
  need(labels.length,"missing target enum "+id);
  const specifier=ctx.typeImport(ctx.scope,[id],true);
  return ["import { "+id+" } from "+q(specifier)+";", "export { "+id+" };",
    "export function "+id+"_desc(self: "+id+"): string {","    switch (self) {",...labels,
    "    }",'    throw TypeError("invalid '+id+'");',"}"];
}

export class DiagnosticDisplays{
  readonly api:Row=[];
  readonly imports=new Set<string>();
  readonly methods=new Set<string>();
  readonly sources=new Map<string,string>();
  private readonly declared=new Set<string>();
  private readonly convert:RecordScope;
  private borrowed=false;
  constructor(private readonly ctx:RecordIndex){
    const diag=definition(ctx.scope,"rustc_errors::Diag","struct","rustc_errors::diagnostic");
    const owner=diag.find(["MultiSpan"])?.owner.child("diagnostic_impls");
    need(owner?.id==="rustc_error_messages::diagnostic_impls","missing diagnostic argument conversions");
    this.convert=owner;
  }
  private borrow(){
    if(this.borrowed)return;
    this.borrowed=true;
    this.api.push("declare const borrow: unique symbol;","type Borrow<$a> = { readonly [borrow]?: $a };");
  }
  project(row:Row,params:Row):DiagnosticProjection|undefined{
    const s=this.ctx.scope,raw=row.join(""),convert=this.convert;
    const register=(id:string,path?:string)=>{
      if(path)this.sources.set(id,path);
      if(this.declared.has(id))return false;
      this.declared.add(id);
      this.imports.add(id);
      return true;
    };
    if(raw==="NonZero<u32>"){
      if(register("NonZero","std::num::NonZero")){
        need(s.primitive("u32")&&s.find(["NonZero"])?.external==="core::num::nonzero::NonZero"&&
          convert.find(["std","num","NonZero"])?.external==="core::num::nonzero::NonZero","invalid NonZero<u32>");
        displayImpl(convert,convert,"std::num::NonZero<u32>");
        this.imports.add("u32");
        this.api.push('export type { NonZero } from "@rc2ts/compat";');
      }
      return {type:raw,argument:value=>"String("+value+".get())"};
    }
    if(raw==="ParseIntError"){
      if(register(raw,"std::num::ParseIntError")){
        need(s.find([raw])?.external==="core::num::error::ParseIntError"&&
          convert.find([raw])?.external==="core::num::error::ParseIntError","invalid integer parse error");
        displayImpl(convert,convert,raw);
        this.api.push("export interface ParseIntError { to_string(): string }");
      }
      return {type:raw,argument:value=>value+".to_string()"};
    }
    if(row.length===1&&s.find(row)?.owner.id==="rustc_target::spec"){
      if(register(raw,"rustc_target::spec::"+raw)){
        const spec=definition(s,raw,"enum","rustc_target::spec");
        displayImpl(spec,convert,raw);
        this.api.push(...targetDescription(this.ctx,spec,raw));
        this.methods.add(raw+"_desc");
      }
      return {type:raw,argument:value=>raw+"_desc("+value+")"};
    }
    if(row.join(" ")==="Box < dyn Error >"){
      if(register("Error","std::error::Error")){
        const b=s.find(["Error"]);
        need(s.prelude("Box")&&b?.kind==="trait"&&b.external==="core::error::Error"&&
          convert.prelude("Box")&&convert.find(["std","error","Error"])?.external===b.external,"unverified boxed error");
        displayImpl(convert,convert,"Box<dyn std::error::Error>");
        this.imports.add("Box");
        this.api.push('export type { Box } from "@rc2ts/compat";',
          'export type { MessageError as Error } from "@rc2ts/host";');
      }
      return {type:"Box<Error>",argument:value=>value+".toString()"};
    }
    const borrowed=row[0]==="&"&&row[1]==="'",base=(borrowed?row.slice(3):row).join(""),life="$"+row[2];
    const name=base.split("::").at(-1)!;
    if(borrowed?base!=="TargetTuple"&&name!=="Path":name!=="PathBuf")return;
    if(borrowed){
      need(params.includes(life),"unbound diagnostic borrow");
      this.borrow();
    }
    if(base==="TargetTuple"){
      if(register(base,"rustc_target::spec::TargetTuple")){
        const owner=definition(s,base,"enum","rustc_target::spec::tuple");
        displayImpl(owner,convert,"&TargetTuple");
        signature(owner,'impl fmt::Display for TargetTuple{fn fmt(&self,f:&mut fmt::Formatter<\'_>)->fmt::Result{write!(f,"{}",self.debug_tuple())}}');
        signature(owner,"pub fn debug_tuple(&self)->String");
        this.api.push("export type TargetTuple<$a> = Borrow<$a> & { debug_tuple(): string };");
      }
      return {type:base+"<"+life+">",argument:value=>value+".debug_tuple()"};
    }
    const path="std::path::"+name,short=base===name;
    need((short||base===path)&&s.find(base.split("::"))?.external===path&&convert.find([name])?.external===path,
      "unverified standard path");
    if(!this.declared.has(base)){
      this.declared.add(base);
      this.imports.add(short?name:"std");
      if(short)this.sources.set(name,path);
      const head=borrowed?"impl<'a> IntoDiagArg for &'a Path":"impl IntoDiagArg for PathBuf";
      signature(convert,head+"{fn full_string(self)->DiagArgValue{DiagArgValue::Str(Cow::Owned(self.display().to_string()))}}");
      const ty="export type "+name+(borrowed?"<$a>":"")+' = import("@rc2ts/host").BytePath'+(borrowed?" & Borrow<$a>":"")+";";
      this.api.push(short?ty:"export namespace std { export namespace path { "+ty+" } }");
    }
    return {type:(short?"":"std.path.")+name+(borrowed?"<"+life+">":""),argument:value=>value+".display"};
  }
}

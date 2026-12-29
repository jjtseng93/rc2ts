// An associated constant can initialize a named record. Keep references
// to static string and slice data explicit instead of assigning an object
// to the opaque handle reserved for inputs that are only passed through.
import {basename} from "node:path";
import {parts,type Row} from "./item-syntax";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {indent,type Imports} from "./record-code";
import {structure,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {projectionUses,type Projection} from "./record-projection";
import {associatedType,type AssociatedType} from "./trait-constants";

export type RecordProjection=Projection&{shape:string;declarations:string;fields:Map<string,AssociatedType>};
export function constantRecord(ctx:RecordIndex,b:RecordBinding,spec:string):RecordProjection|undefined{
  const {owner,name}=b,decl=owner.source().items.get(name);
  if(!decl||decl.vis!=="pub")return;
  // Callers can be compiled before and after the owner in one tree. Keep
  // their type-only projection on a single alias in both cases, checking
  // that a complete owner really exports the same record layout.
  const full=owner===ctx.scope?undefined:ctx.load(owner);
  if(full&&!full.includes("export interface "+name+" {"))return;
  const fields=structure(decl);
  if(!fields?.size)return;
  const members=new Map<string,AssociatedType>(),builtins=new Set<string>(),opaque=new Map<string,RecordBinding>();
  for(const a of decl.attrs){
    if(metadataAttribute(a))continue;
    if(a[0]!=="derive"||a[1]!=="("||a.at(-1)!==")"||
      !parts(a.slice(2,-1)).every(p=>p.length===1&&["Debug","Clone","Copy","Default"].includes(p[0])&&
        owner.prelude(p[0])&&!owner.macro(p)))return;
  }
  function type(t:AssociatedType):string{
    if(t.binding){
      if(!t.binding.symbolType||t.args.length||t.name!==t.binding.name)
        throw SyntaxError("unsupported constant field "+t.name);
      opaque.set(t.name,t.binding);
      return t.name;
    }
    if(t.name==="bool"){
      builtins.add("bool");
      return "bool";
    }
    if(t.name==="Option"&&t.args[0].name!=="Option"){
      builtins.add("Option");
      return "Option<"+type(t.args[0])+">";
    }
    if(t.lifetime!=="static")throw SyntaxError("expected a shared static reference");
    if(t.name==="&str"){
      builtins.add("str");
      builtins.add("$static");
      return "$static<str>";
    }
    if(t.name==="&[]"){
      const item=type(t.args[0]);
      builtins.add("$static");
      return "$static<["+item+"]>";
    }
    throw SyntaxError("unsupported static input "+t.name);
  }
  const body:Row=[];
  for(const [key,f] of fields){
    if(f.vis!=="pub"||f.initial)return;
    const t=associatedType(owner,f.type);
    body.push(key+": "+type(t)+",");
    members.set(key,t);
  }
  if(!builtins.has("$static"))return;
  const imports:Imports=new Map([...opaque.keys()].map(id=>[id,{id,value:false}]));
  const {lines,order}=projectionUses(owner,imports);
  const names=["bool","str","$static","Option"].filter(x=>builtins.has(x));
  const types=names.filter(n=>!n.startsWith("$")&&n!=="Option");
  const block=types.length?['export type { '+types.join(", ")+' } from "@rc2ts/compat";']:[];
  block.push("export type $static<T> = T extends [infer E] ? readonly E[] : T;");
  if(builtins.has("Option"))block.push("export type Option<T> = T | null;");
  for(const id of order){
    const type=opaque.get(id)!;
    const from=ctx.typeImport(type.owner,[type.name]);
    block.push("export type { "+id+" } from "+JSON.stringify(from)+";");
  }
  const dest="./@"+basename(owner.file,".rs");
  const shape=["export interface "+typeName(name)+" {",...body.map(indent),"}"].join("\n");
  if(full&&!full.includes(shape))throw SyntaxError("incompatible constant record "+spec);
  const ts=["import { "+[...names,...order].join(", ")+" } from "+JSON.stringify(dest)+";","",
    ...decl.attrs.map(a=>attributeComment(["#","[",...a,"]"])),
    shape,""].join("\n");
  return {shape,fields:members,declarations:block.join("\n")+"\n",scope:owner,key:name,spec,ts,
    source:[...lines,decl.row.join(" ")].join("\n"),reexports:new Set()};
}

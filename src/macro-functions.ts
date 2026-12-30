// A block of local text macros followed by functions in the same module.
// These macros are made available to #[macro_use] parents. An invocation
// in the function body still needs expansion and cannot use this path.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {bind,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {bodyModule,type BodyOptions} from "./body-emitter";
import {macroTranscribers} from "./macro-transcribers";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {Use} from "./use";

function outputFunctions(rows:Entry[],uses:Use[],ctx:RecordIndex,notes:(end:number)=>Row,names:Row){
  const scope=ctx.scope;
  function named(path:string){
    const b=uses.filter(u=>u.path.join("::")===path);
    need(b.length===1&&!b[0].glob,"standard stream import "+path);
    return b[0].local;
  }
  const fmt=typeName(named("std::fmt")),io=typeName(named("std::io")),writer=named("std::io::Write");
  need(uses.length===3&&(writer==="_"||writer==="Write")&&
    scope.find([fmt,"Arguments"])?.external==="core::fmt::Arguments"&&
    scope.find([io])?.external==="std::io"&&
    ["std::io::Write","core::io::write::Write"].includes(scope.find(["std","io","Write"])?.external??""),
    "format and I/O types");
  const imports=["fmt"+(fmt==="fmt"?"":" as "+fmt),"io"+(io==="io"?"":" as "+io),
    "type Write"+(writer==="Write"?"":" as _")];
  const bindings=['export {type fmt,io,type Write} from "@rc2ts/stdio";'];
  const providers=new Map<string,string>(),code:Row=[];
  const fnNames=rows.map(({d})=>d.row[d.start+1]);
  const locals=[fmt,io,...names,...fnNames];
  if(writer!=="_")locals.push(writer);
  distinct(locals);
  for(const {at,d:{start,vis,attrs,row}} of rows){
    need(!attrs.length&&(vis==="pub"||vis==="crate"||vis==="super"),"public stream helper");
    const a=read(row.slice(start),`fn @name(@arg:@fmt::Arguments<'_>){
      if @io::@stream().write_fmt(@arg).is_err(){@path::@unit.@raise();}
    }`,{fmt:[fmt],io:[io]});
    const path=a.path[0],unit=typeName(a.unit[0]),m=typeName(a.raise[0]),stream=a.stream[0],arg=a.arg[0];
    distinct([...locals,path,arg]);
    need((stream==="stdout"||stream==="stderr")&&
      scope.find([io,stream])?.external==="std::io::stdio::"+stream,"standard stream function");
    const b=scope.find([path,unit]);
    need(b&&b.owner.local&&b.name===unit&&b.kind==="struct","unit error receiver");
    const def=b.owner.source(),item=def.items.get(unit);
    need(item&&item.vis==="pub"&&bind(item.row.slice(item.start),"struct @unit;",a)&&
      def.implementations.some(impl=>bind(impl.row,"impl @unit {pub fn @raise(self)->! @@body}",a))&&
      ctx.recordExport?.(b.owner,unit,"export class "+unit+"{\n    "+m+"=():never=>{"),"translated unwind method");
    const spec=ctx.link(b.owner),prev=providers.get(path);
    need(!prev||prev===spec,"ambiguous error namespace");
    if(!prev){
      providers.set(path,spec);
      bindings.push("export * as "+path+" from "+JSON.stringify(spec)+";");
      imports.push(path);
    }
    code.push(...notes(at+row.length),
      "export function "+a.name[0]+"("+arg+": "+fmt+".Arguments) {",
      "    if ("+io+"."+stream+"().write_fmt("+arg+").is_err()) {",
      "        new "+path+"."+unit+"()."+m+"();",
      "    }","}","");
  }
  ctx.provide(scope,"imports",bindings.join("\n")+"\n");
  return {header:"import { "+imports.join(", ")+" } from "+JSON.stringify(ctx.relative(scope,"imports"))+";",
    code:code.join("\n")};
}

export function macroFunctions(source:string,tokens:Row,get:(()=>RecordIndex)|undefined,
                               ordinary:(source:string)=>string,options:BodyOptions={}){
  if(!tokens.includes("macro_rules")||!tokens.includes("fn"))return;
  const group=implementationItems(tokens,["macro_rules","use","fn"],false);
  if(!group||group.items[0]?.kind!=="macro_rules")return;
  const index=group.items.findIndex(e=>e.kind==="fn");
  if(index<1)return;
  const funcs=group.items.slice(index);
  if(funcs.some(e=>e.kind!=="fn"))return;
  const rules=group.items.slice(0,index),first=rules[0].at,last=rules.at(-1)!;
  const names=rules.filter(e=>e.kind==="macro_rules").map(({d})=>d.row[d.start+2]);
  if(funcs.some(({d})=>names.some(n=>d.row.includes(n))))return;
  const offsets:number[]=[],raw=rustTokens(source,false,offsets),active=tokens.filter(t=>!t.startsWith("//"));
  if(raw.length!==active.length||raw.some((x,i)=>x!==active[i]))return;
  const end=last.at+last.d.row.length;
  const part=source.slice(offsets[first],offsets[end-1]+raw[end-1].length);
  const macros=macroTranscribers(part,raw.slice(first,end));
  if(!macros)return;
  if(rules.some(e=>e.kind==="use")){
    // macroTranscribers checked that the interleaved uses reexport only
    // already declared local macros. Resolve all other imports and every
    // function against the ordinary structured body checker.
    if(!get||group.groups.flat().some(u=>names.includes(u.local)))return;
    const remainder=source.slice(0,offsets[first])+source.slice(offsets[end-1]+raw[end-1].length);
    const code=bodyModule(rustTokens(remainder,"docs"),get(),options,source);
    const imports=/^(?:import [^\n]+;\n+)+/.exec(code)?.[0]??"";
    return imports+macros+"\n"+code.slice(imports.length).trimStart();
  }
  const before=group.notes(first+1);
  group.notes(end);
  if(!group.groups.length){
    const rest=ordinary(source.slice(offsets[end-1]+raw[end-1].length));
    return [...before,macros,rest].join("\n");
  }
  if(!get||!tokens.includes("write_fmt"))return;
  const result=outputFunctions(funcs,group.groups.flat(),get(),group.notes,names);
  return [result.header,"",...before,macros,result.code,...group.notes(Infinity)].join("\n").trimEnd()+"\n";
}

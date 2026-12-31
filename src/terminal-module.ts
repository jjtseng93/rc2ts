// A recursive Vec-backed document type with an inherent parser, writer,
// and From conversion. Resolve both children in the declaration owner's
// scope. For external streams only the Unix pass-through arm is supported.
import {implementationItems} from "./associated-impl-syntax";
import {bind,inside,print,read,type Captures} from "./choice-head";
import {includes} from "./clock-inputs";
import {item,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {recordDeclarations,type RecordIndex,type RecordScope} from "./record-index";
import {ensure} from "./sequence-expr";
import {fromLibrary} from "./terminal-parser";
import {terminalTree} from "./terminal-tree";
import type {ResolveUse} from "./use";

function standardOutput(s:RecordScope){
  fromLibrary(s,"std::io::stdout","std::io::stdio::stdout");
  fromLibrary(s,"std::io::Stdout","std::io::stdio::Stdout","struct");
  fromLibrary(s,"std::io::Write","core::io::write::Write","trait");
  const alias=s.find(["anstream","Stdout"]),implementation=s.find(["anstream","AutoStream"]);
  ensure(alias?.name==="Stdout"&&alias.kind==="type"&&alias.owner.id==="anstream"&&
    alias.owner.registry?.startsWith("anstream-")&&implementation?.name==="AutoStream"&&
    implementation.kind==="struct"&&implementation.owner.registry===alias.owner.registry);
  const defs=alias.owner.packageTokens?.(),source=implementation.owner.packageTokens?.();
  ensure(defs&&source&&includes(defs,"pub type Stdout=AutoStream<std::io::Stdout>;"));
  const lock=s.find(["anstream","stream","AsLockedWrite"]),stream=lock?.owner.packageTokens?.();
  ensure(lock?.kind==="trait"&&lock.owner.registry===alias.owner.registry&&stream&&
    includes(source,"use crate::stream::AsLockedWrite;")&&includes(source,"use crate::stream::RawStream;")&&
    includes(stream,"impl RawStream for std::io::Stdout{}")&&
    includes(stream,"impl AsLockedWrite for std::io::Stdout{type Write<'w>=std::io::StdoutLock<'w>;"+
      "#[inline] fn as_locked_write(&mut self)->Self::Write<'_>{self.lock()}}"));
  const blocks=recordDeclarations(source).implementations;
  function methods(head:string){
    const candidates=blocks.flatMap(d=>bind(d.row,head+" @@body")?.body?[d.row]:[]);
    ensure(candidates.length===1);
    return inside(read(candidates[0],head+" @@body").body);
  }
  const ctor=methods("impl<S> AutoStream<S> where S:RawStream,");
  const always=item(ctor,"fn","always").tokens;
  read(always,"pub fn always(raw:S)->Self{if cfg!(windows)@@windows else{Self::always_ansi(raw)}}");
  const ansi=item(ctor,"fn","always_ansi").tokens;
  ensure(bind(ansi,"pub fn always_ansi(raw:S)->Self{Self::always_ansi_(raw)}")||
    bind(ansi,"pub fn always_ansi(raw:S)->Self{{if raw.is_terminal(){let _=anstyle_query::windows::enable_ansi_colors();}}Self::always_ansi_(raw)}"));
  read(item(ctor,"fn","always_ansi_").tokens,
    "fn always_ansi_(raw:S)->Self{let inner=StreamInner::PassThrough(raw);AutoStream{inner}}");
  const write=methods("impl<S> std::io::Write for AutoStream<S> where S:RawStream+AsLockedWrite,");
  for(const fn of ["write_all","flush"]){
    const args=fn==="flush"?"":",buf:&[u8]",input=fn==="flush"?"":"buf";
    read(item(write,"fn",fn).tokens,"fn "+fn+"(&mut self"+args+")->std::io::Result<()>{match &mut self.inner{"+
      "StreamInner::PassThrough(w)=>w.as_locked_write()."+fn+"("+input+"),@@@rest}}");
  }
}

const formatter="Option<&(dyn Fn(&str,&mut Vec<u8>)->io::Result<()>+'static)>";
function child(ctx:RecordIndex,a:Captures,parse:boolean){
  const s=ctx.scope,module=typeName(a[parse?"parser":"writer"][0]),name=typeName(a[parse?"scan":"emit"][0]);
  const scope=s.child(module),b=s.find([module,name]);
  ensure(scope?.local&&b?.owner===scope&&b.kind==="fn"&&b.name===name);
  const fn=scope.source().items.get(name);ensure(fn);
  const signature=parse?"(@source:&str)->@stream<'_>":
    "(@input:&@stream<'_>,@sink:&mut Vec<u8>,@callback:"+formatter+",)->io::Result<()>";
  const c=read(fn.row,"pub(crate) fn @entry"+signature+" @@body",{stream:a.stream,entry:[name]});
  const header=parse?"(@source: str): @stream {":
    "(@input: @stream, @sink: Vec<u8>, @callback: Option<(text: str, buf: Vec<u8>) => io.Result>): io.Result {";
  ensure(ctx.recordExport?.(scope,name,"export function "+name+print(c,header)));
  ensure(scope.find(a.stream)?.owner===s&&scope.find(a.tree)?.owner===s);
  return "export * as "+module+" from "+JSON.stringify(ctx.relative(scope))+";";
}

function shape(ctx:RecordIndex,api:ReturnType<typeof terminalTree>,a:Captures){
  const node=a.tree[0],stream=a.stream[0],lifetime="$"+a.a[0];
  const entries:Row[]=[],constraint:Row=[],members=new Map<string,Set<string>>(),ctors:Row=[];
  for(const [tag,{tuple,keys,types,width}] of api.vars){
    function args(typed:boolean){
      const fields=types.map((type,i)=>{
        const str=typed?lifetime+" & str":"str";
        const field=type==="number"?width!:type===stream?(typed?stream+"<"+lifetime+">":"Stream<Node>"):
          type==="string|null"?"Option<"+str+">":str;
        const ref='V['+JSON.stringify(tag)+']['+(tuple?i:JSON.stringify(keys[i]))+']'+(type===stream?'["self"]':'');
        const set=members.get(keys[i])??new Set<string>();members.set(keys[i],set);set.add(ref);
        return tuple?field:keys[i]+": "+field;
      });
      return !keys.length||tuple?"["+fields.join(", ")+"]":"{ "+fields.join(", ")+" }";
    }
    entries.push([tag,args(true)]);
    constraint.push(tag+": "+args(false)+";");
    if(!types.includes(stream)){
      ensure(!tuple||keys.length<=1);
      const field=keys.length?(tuple?keys[0]:"fields"):"";
      const param=field?field+": Parameters<typeof Node."+tag+">[0]":"";
      ctors.push(tag+"("+param+") { return Node."+tag+"("+field+"); },");
    }
    else{
      ensure(tuple&&types.every(t=>t===stream||t==="number"));
      const params=keys.map((k,i)=>k+": "+(types[i]===stream?"Stream<Node>":width));
      const values=keys.map((k,i)=>k+(types[i]===stream?".self":""));
      ctors.push(tag+"("+params.join(", ")+") { return Node."+tag+"("+values.join(", ")+"); },");
    }
  }
  const spec=ctx.relative(api.owner,"api");
  const companion=[
    'import { type Vec as Buffer, type u8, type u16, type str, type Option, io, anstream } from "@rc2ts/term";',
    'import { '+node+" as Node, "+stream+" as Raw } from "+JSON.stringify(api.spec)+";",
    "import type { "+stream+" as Document } from "+JSON.stringify(ctx.relative(api.owner))+";",
    "export { type u8, type u16, type str, type Option, io, anstream };",
    child(ctx,a,true),child(ctx,a,false),
    "export type Vec<T> = T extends u8 ? Buffer<T> : readonly T[];",
    "export type Fn<T extends [str, Buffer<u8>], R> = (...args: T) => R;",
    "export class Stream<T extends Node> {",
    "    constructor(readonly self: readonly T[]) {}",
    "    static defaults(this: new(items: Raw) => Document<str>) { return new this(Raw.defaults()); }",
    "    static clone(this: new(items: Raw) => Document<str>, value: Stream<Node>) { return new this(Raw.clone(value.self)); }",
    "    static eq(a: Stream<Node>, b: Stream<Node>) { return Raw.eq(a.self, b.self); }",
    "    static debug(s: Stream<Node>) { return Raw.debug(s.self); }",
    "}",
    "export const Tree = {",indent(ctors.join("\n")),"};",
    "export interface Tree<V extends {",indent(constraint.join("\n")),"}> extends Node {",
    '    readonly kind: keyof V & Node["kind"];',
    ...[...members].map(([k,set])=>"    readonly "+k+": "+[...set].join(" | ")+";"),"}",""
  ].join("\n");
  ctx.provide(api.owner,"api",companion,spec);
  return {spec,entries:entries.map(([k,t])=>"    "+k+": "+t+",").join("\n")};
}

function inherent(row:Row,names:Captures){
  const header=read(row,"impl<'@a>@stream<'@a> @@body",names);
  const methods=implementationItems(inside(header.body),["fn"],false);
  ensure(methods&&methods.items.length===2&&!methods.groups.length);
  let a=header;
  const lines:Row=[];
  for(const {d} of methods.items){
    const parse=bind(d.row,"#[must_use]pub fn @parse(@text:&str)->@stream<'_>{@parser::@scan(@text)}",a);
    if(parse){
      ensure(!a.parse);a=parse;
      lines.push(print(a,"static @parse(@text: str): @stream<str> {\n    return new @stream(@parser.@scan(@text));\n}"));
    }else{
      ensure(!a.write);
      a=read(d.row,"pub fn @write(&self,@buf:&mut Vec<u8>,@fmt:"+formatter+",)->io::Result<()>{@writer::@emit(self,@buf,@fmt)}",a);
      lines.push(print(a,"@write(@buf: Vec<u8>, @fmt: Option<Fn<[str, Vec<u8>], io.Result<void>>>,): io.Result<void> {\n"+
        "    return @writer.@emit(this.self, @buf, @fmt);\n}"));
    }
  }
  ensure(a.parse&&a.write&&a.parse[0]!==a.write[0]&&a.parser[0]!==a.writer[0]);
  return {a,ts:print(a,"export class @stream<$@a> extends Stream<@tree<$@a>> {\n")+indent(lines.join("\n"))+"\n}"};
}

export function streamMethods(scope:RecordScope,stream:string){
  const item=scope.source().items.get(stream);
  ensure(item);
  const v=read(item.row,"#[derive(Clone,Debug,Default,PartialEq)]pub struct @stream<'@a>(Vec<@tree<'@a>>);",{stream:[stream]});
  const rows=scope.source().implementations.filter(d=>bind(d.row,"impl<'@a>@stream<'@a> @@body",v));
  ensure(rows.length===1);
  return inherent(rows[0].row,v).a;
}

export function terminalModule(tokens:Row,r:ResolveUse){
  if(!r.recordIndex||!["anstream","always","Stdout","Fn","impl","From","enum","mod"].every(k=>tokens.includes(k)))return;
  const program=implementationItems(tokens,["struct","enum","impl","mod","fn"],true);if(!program)return;
  const ctx=r.recordIndex(),s=ctx.scope,uses=s.source().uses;
  if(uses.length!==1||!bind(uses[0],"use std::io;"))return;
  ensure(r.cfg?.has("unix")&&!r.cfg.has("windows")&&r.standardPrelude?.([],["Vec","Option","Fn","From"],[]));
  fromLibrary(s,"io::Result","core::io::error::Result","type");
  standardOutput(s);
  function one(kind:string,form?:string){
    const matches=program!.items.filter(e=>e.kind===kind&&(!form||bind(e.d.row,form)));
    ensure(matches.length===1);return matches[0];
  }
  const struct=one("struct"),enumeration=one("enum"),output=one("fn");
  const v=read(struct.d.row,"#[derive(Clone,Debug,Default,PartialEq)]pub struct @stream<'@a>(Vec<@tree<'@a>>);");
  typeName(v.a[0]);
  const api=terminalTree(ctx,s.id.split("::").at(-1)!,typeName(v.stream[0]),typeName(v.tree[0]));
  ensure(api.owner===s&&enumeration.d.row[enumeration.d.start+1]===v.tree[0]);
  const methods=one("impl","impl<'@a>@stream<'@a> @@body");
  const {a,ts}=inherent(methods.d.row,v);
  const ctor=one("impl","impl<'@a>From<Vec<@tree<'@a>>> for @stream<'@a> @@body");
  const from=read(ctor.d.row,"impl<'@a>From<Vec<@tree<'@a>>> for @stream<'@a>{fn from(@value:Vec<@tree<'@a>>)->Self{Self(@value)}}",v);
  const create=read(output.d.row,"pub fn @create()->anstream::Stdout{anstream::Stdout::always(std::io::stdout())}");
  const modules=new Set([a.parser[0],a.writer[0]]);
  const {spec,entries}=shape(ctx,api,a);
  const lines=[print(a,"import { io, @parser, @writer, anstream, Vec, u8, u16, str, Option, Tree, Fn, Stream } from ")+JSON.stringify(spec)+";",""];
  for(const e of program.items){
    lines.push(...program.notes(e.at+e.d.row.length));
    if(e===struct)continue;
    else if(e===enumeration)lines.push(print(v,"export type @tree<$@a> = Tree<{"),entries,"}>;",print(v,"export const @tree = Tree;"),"");
    else if(e===methods)lines.push(ts,"");
    else if(e===output)lines.push(print(create,"export function @create(): anstream.Stdout {\n    return anstream.Stdout.always(io.stdout());\n}"),"");
    else if(e===ctor)lines.push(print(from,"export function From_@stream<$@a>(@value: Vec<@tree<$@a>>): @stream<$@a> {\n    return new @stream(@value);\n}"),"");
    else ensure(e.kind==="mod"&&modules.delete(read(e.d.row,"mod @module;").module[0]));
  }
  ensure(modules.size===0);
  return [...lines,...program.notes(Infinity)].join("\n");
}

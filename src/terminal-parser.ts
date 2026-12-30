import {implementationItems} from "./associated-impl-syntax";
import {bind} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {ensure} from "./sequence-expr";
import {breaks,normalize} from "./terminal-breaks";
import {bytePatterns} from "./terminal-byte-patterns";
import {ParserItems} from "./terminal-parser-items";
import {plaintext} from "./terminal-plaintext";
import {recursive} from "./terminal-recursive";
import {terminalTree} from "./terminal-tree";
import type {ResolveUse} from "./use";

export function fromLibrary(s:RecordScope,path:string,expected:string,kind="fn"){
  const b=s.find(path.split("::"));
  ensure(b?.kind===kind&&!b.owner.local&&b.external===expected&&b.owner.id+"::"+b.name===expected);
}

export function parserImports(s:RecordScope){
  const uses=s.source().uses;
  if(uses.length!==2||!uses.some(row=>bind(row,"use std::{iter,mem,str};")))return;
  for(const row of uses){
    const names=bind(row,"use crate::@module::{@stream,@tree};");
    if(names)return names;
  }
}

export function terminalParser(tokens:Row,r:ResolveUse){
  if(!r.recordIndex||!["trim_ascii_start","dedup_by","starts_with","saturating_sub","from_utf8"].every(t=>tokens.includes(t)))return;
  const ctx=r.recordIndex(),s=ctx.scope,names=parserImports(s);if(!names)return;
  const program=implementationItems(tokens,["struct","enum","type","fn","const"],false);
  ensure(program&&program.groups.length===2&&
    r.standardPrelude?.([],["Vec","Some","None","Option","FnOnce","matches","vec","unreachable"],[]));
  fromLibrary(s,"str::from_utf8","core::str::converts::from_utf8");
  fromLibrary(s,"iter::once","core::iter::sources::once::once");
  fromLibrary(s,"mem::swap","core::mem::swap");
  const tree=typeName(names.tree[0]),stream=typeName(names.stream[0]);
  const api=terminalTree(ctx,names.module[0],stream,tree);
  ensure(api.owner===s.parent?.());
  const p=new ParserItems(program.items,program.notes,api.vars,tree,stream,api.spec);
  p.constants();
  p.declaration("type","type @parsed<'@a>=(@tree<'@a>,&'@a [u8]);","class @parsed { constructor(readonly tree: @tree, readonly rest: Bytes) {} }");
  p.declaration("type","type @result<'@a>=Option<@parsed<'@a>>;","type @result = Option<@parsed>;");
  const derive="#[derive(Clone,Copy,Debug,PartialEq)]";
  p.declaration("struct",derive+"struct @context{top_block:bool=false,prev:@prevType=@prevType::Whitespace,}",
    "class @context {\n    constructor(readonly top_block = false, readonly prev: @prevType = @prevType.Whitespace) {}\n}");
  p.declaration("enum",derive+"enum @prevType{Newline,Whitespace,Escape,Any,}",
    "enum @prevType { Newline, Whitespace, Escape, Any }");
  p.declaration("enum",derive+"enum @opt{TrimNoEsc,None,}","export enum @opt { TrimNoEsc, None }");
  recursive(p);
  bytePatterns(p);
  normalize(p);
  breaks(p);
  plaintext(p);
  return p.finish();
}

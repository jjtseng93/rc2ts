// Resolve a group of feature declarations without turning method-only
// projections into complete modules. Constructor order, symbols and issues
// all come from the invocation linked to the local macro definition.
import {posix} from "node:path";
import {bind,inside,read,print} from "./choice-head";
import {binding} from "./flow-bindings";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

export function featureSymbol(s:RecordScope,name:string){
  const v=s.find(["sym",name]);
  need(v?.owner.id==="rustc_span::symbol::sym_generated"&&v.symbolValue!==undefined,"missing feature symbol "+name);
  return v.symbolValue;
}

export function languageTable(s:RecordScope){
  const {macros,tokens}=s.source(),entries:Row=[];
  const definitions=[...macros.values()].filter(row=>row.includes("UNSTABLE_LANG_FEATURES"));
  need(definitions.length===1,"unique language table");
  const body=definitions[0],k=read(body,`macro_rules! @name{
    ($($(#[doc=$doc:tt])*($status:ident,$feature:ident,$ver:expr,$issue:expr),)+)=>{
      pub static UNSTABLE_LANG_FEATURES:&[Feature]=&[
        $(Feature{name:sym::$feature,since:$ver,issue:to_nonzero($issue),}),+
      ];
      impl Features @@methods
    };
  }`);
  const methods=inside(k.methods);
  read(methods.slice(0,methods.indexOf("*")+1),`$(pub fn $feature(&self)->bool{self.enabled(sym::$feature)})*`);
  const name=typeName(k.name[0]);
  const sites=tokens.flatMap((v,i)=>v===name&&tokens[i+1]==="!"&&tokens[i+2]==="("? [i]:[]);
  need(sites.length===1&&tokens.indexOf(name)<sites[0],"feature invocation");
  const input=tokens.slice(sites[0],groupEnd(tokens,sites[0]+2)+1);
  const call=read(input,"@name!@@args;",k);
  const names=new Map<string,string>(),symbols=new Set<string>();
  const statuses=new Set<string>();
  for(const row of parts(inside(call.args,"("))){
    const h=read(row,"(@status,@key,@@version,@@@issue)");
    const key=h.key[0],value=featureSymbol(s,key),status=h.status[0];
    const version=stringToken(h.version[0]);
    need(version!==undefined&&!names.has(key)&&!symbols.has(value),"duplicate or invalid feature "+key);
    const issue=bind(h.issue,"Some(@@n)")?.n[0];
    if(issue===undefined)read(h.issue,"None");
    else need(/^\d+$/.test(issue)&&Number(issue)<=0xffff_ffff,"issue number");
    names.set(key,value);symbols.add(value);statuses.add(status);
    entries.push("    ["+[status,value,version].map(x=>JSON.stringify(x)).join(", ")+", "+(issue===undefined?"None":"Some("+Number(issue)+")")+"],");
  }
  need(entries.length,"empty feature table");
  const target=s.parent?.();
  need(target&&target.id==="rustc_feature","feature owner");
  same(s,"Feature",binding(target,"Feature","struct"));
  same(s,"to_nonzero",binding(target,"to_nonzero","fn"));
  const imports=["use rustc_span::{Span,Symbol,sym};","use super::{Feature,to_nonzero};"];
  for(const imp of imports)signature(s,imp);
  const source=[...imports,...body,...input].join(" ");
  const code=[
    'import { type Symbol, type str, type Option, type u32, None, Some } from "@rc2ts/compat";',
    'import { type Feature, to_nonzero } from "rustc_feature/@Feature.to_nonzero";',
    "function "+name+"(rows: ["+[...statuses].map(v=>JSON.stringify(v)).join("|")+", Symbol, str<\"static\">, Option<u32>][]): readonly Feature[] {",
    "    return rows.map(([, $feature, $ver, $issue]) => ({",
    "        name: $feature, since: $ver, issue: to_nonzero($issue),",
    "    }));",
    "}",
    "export const UNSTABLE_LANG_FEATURES = "+name+"([",...entries,"]);",""
  ].join("\n");
  checkSimilarity(s.id+"::UNSTABLE_LANG_FEATURES",source,code);
  return {names,source,code};
}

function table(s:RecordScope,id:string,field:string){
  const owner=s.child(id);
  need(owner,"feature module "+id);
  for(const row of s.source().uses){
    const d:Directives={uses:[],modules:[]};
    if(readDirective(row,0,d)!==row.length||row[0]!=="pub")continue;
    if(d.uses.some(u=>u.local===field&&u.path.join("::")===id+"::"+field)){
      const b=s.find([field]);
      need(!b||b.owner===owner,"feature reexport "+field);
      return owner;
    }
  }
  throw SyntaxError("missing feature export "+field);
}

export function featureIssues(ctx:RecordIndex,s:RecordScope){
  const gate=binding(s,"GateIssue","enum"),lib=gate.owner;
  same(lib,"GateIssue",gate);
  same(lib,"find_feature_issue",binding(s,"find_feature_issue","fn"));
  need(lib.id==="rustc_feature","feature lookup source");
  const accepted=table(lib,"accepted","ACCEPTED_LANG_FEATURES"),removed=table(lib,"removed","REMOVED_LANG_FEATURES");
  const unstable=table(lib,"unstable","UNSTABLE_LANG_FEATURES");
  for(const [module,name] of [[accepted,"ACCEPTED_LANG_FEATURES"],[removed,"REMOVED_LANG_FEATURES"]] as const){
    const code=ctx.load(module);
    need(code&&code.includes("export const "+name+" = ")&&code.includes('from "rustc_feature/@Feature.to_nonzero"'),"missing "+name);
    ctx.link(module);
  }
  const data=languageTable(unstable);
  ctx.provide(unstable,"features",data.code);
  const local=(owner:RecordScope)=>{
    const file=posix.relative(posix.dirname(lib.file),owner.file.replace(/\.rs$/,""));
    return file.startsWith(".")?file:"./"+file;
  };
  const imports=["use std::num::NonZero;","use rustc_span::Symbol;"];
  for(const x of imports)signature(lib,x);
  const rows=["find_lang_feature_issue","GateIssue","find_feature_issue"].map(k=>lib.source().items.get(k)!.row);
  const first=read(rows[0],`fn find_lang_feature_issue(@name:Symbol)->Option<NonZero<u32>>{
    if let Some(@f)=UNSTABLE_LANG_FEATURES.iter().find(|@f|@f.name==@name){return @f.issue;}
    if let Some(@f)=ACCEPTED_LANG_FEATURES.iter().find(|@f|@f.name==@name){return @f.issue;}
    if let Some(@f)=REMOVED_LANG_FEATURES.iter().find(|@f|@f.feature.name==@name){return @f.feature.issue;}
    panic!(@@message);
  }`);
  const text=stringToken(first.message[0]),label="{"+first.name[0]+"}";
  need(text!==undefined&&text.split(label).length===2&&!/[{}]/.test(text.replace(label,"")),"feature panic message");
  const [before,after]=text.split(label).map(k=>JSON.stringify(k));
  read(rows[1],"pub enum GateIssue{Language,Library(Option<NonZero<u32>>),}");
  const second=read(rows[2],`pub fn find_feature_issue(@name:Symbol,@issue:GateIssue)->Option<NonZero<u32>>{
    match @issue{GateIssue::Language=>find_lang_feature_issue(@name),GateIssue::Library(@lib)=>@lib,}
  }`);
  const source=[...imports,...rows.flat(),"pub use accepted::ACCEPTED_LANG_FEATURES;","pub use removed::REMOVED_LANG_FEATURES;",
    "pub use unstable::UNSTABLE_LANG_FEATURES;"].join(" ");
  const ts=[
    'import {NonZero,u32,Symbol,Option,panic} from "@rc2ts/compat";',
    print(first,`function find_lang_feature_issue(@name:Symbol):Option<NonZero<u32>>{
    for(const @f of UNSTABLE_LANG_FEATURES)if(@f.name===@name){
        return @f.issue;
    }
    for(const @f of ACCEPTED_LANG_FEATURES)if(@f.name===@name){
        return @f.issue;
    }
    for(const @f of REMOVED_LANG_FEATURES)if(@f.feature.name===@name){
        return @f.feature.issue;
    }
    return panic(${before}+@name+${after});
}`),
    'export type GateIssue="Language"|{Library:Option<NonZero<u32>>}',
    print(second,`export function find_feature_issue(@name:Symbol,@issue:GateIssue):Option<NonZero<u32>>{
    return typeof @issue==="string" ? find_lang_feature_issue(@name):@issue.Library;
}`),
    'import {ACCEPTED_LANG_FEATURES} from "'+local(accepted)+'";',
    'import {REMOVED_LANG_FEATURES} from "'+local(removed)+'";',
    'import {UNSTABLE_LANG_FEATURES} from "'+local(unstable)+'.features";',""
  ].join("\n");
  checkSimilarity(lib.id+"::find_feature_issue",source,ts);
  return {data,source,ts,path:ctx.provide(lib,"issues",ts)};
}

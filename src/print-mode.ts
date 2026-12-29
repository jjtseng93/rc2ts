// Enum-valued thread-local guards. Validate the lexical macro and lower
// it at its call site using synchronous try/finally in withGuard.
import {read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {parts} from "./fragment";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function printMode(ctx:RecordIndex,path:string){
  const owner=definition(ctx.scope,path,"macro","rustc_middle::ty::print::pretty"),{tokens}=owner.source();
  need(owner.prelude("thread_local")&&!owner.macro(["thread_local"])&&owner.prelude("Drop")&&
    ["core::cell::Cell","std::cell::Cell"].includes(owner.find(["Cell"])?.external??""),"standard thread local helpers");
  const name=path.split("::").at(-1)!;
  const at=tokens.findIndex((x,i)=>x===name&&tokens[i-1]==="macro"&&tokens[i-2]==="pub");
  need(at>=2,"scoped print macro");
  const guard=read(tokens.slice(at-2,groupEnd(tokens,groupEnd(tokens,at+1))),`pub macro @name($e:expr){{
    let _guard=$crate::ty::print::pretty::@helper::with(@mode::@value);$e
  }}`);
  const helper=typeName(guard.helper[0]),mode=typeName(guard.mode[0]),value=typeName(guard.value[0]);
  const decl=owner.source().items.get(mode)?.row;
  need(decl,"mode declaration");
  const choices=read(decl,"#[derive(Copy,Clone,PartialEq,Eq,Debug)] pub enum @mode{@@@choices}",guard).choices;
  const entries=parts(choices).map(c=>{need(c.length===1,"unit mode");return typeName(c[0]);});
  need(entries.includes(value)&&entries.length===new Set(entries).size,"valid print mode");
  const atImpl=tokens.findIndex((t,i)=>t===helper&&tokens[i-1]==="struct"&&tokens[i-2]==="pub");
  need(atImpl>=2,"mode guard struct");
  const end=groupEnd(tokens,groupEnd(tokens,tokens.indexOf("{",atImpl))+4);
  const items=tokens.slice(atImpl-2,end);
  const fields=read(items,`pub struct @helper(@mode);
    impl @helper {pub fn with(mode:@mode)->@helper{@helper(@key.with(|c| c.replace(mode)))}}
    impl Drop for @helper{fn drop(&mut self){@key.with(|c|c.set(self.0))}}`,guard);
  const key=typeName(fields.key[0]);
  const start=tokens.findIndex((t,i)=>t==="thread_local"&&tokens[i+1]==="!"&&tokens[i+2]==="{");
  need(start>=0,"thread local initializer");
  const cells=parts(tokens.slice(start+3,groupEnd(tokens,start+2)-1),";");
  const used=cells.filter(c=>c[0]==="static"&&c[1]===key);
  need(used.length===1,"unique enum cell");
  const initial=typeName(read(used[0],"static @key:Cell<@mode> =const{Cell::new(@mode::@init)}",fields).init[0]);
  need(entries.includes(initial),"initial print mode");
  signature(owner,"use std::cell::Cell;");
  const rust=["use std::cell::Cell;thread_local!{",...used[0],";}",...decl,...items].join(" ");
  const ts=`import {Cell,thread_local} from "@rc2ts/fmt";
const ${key}=thread_local(()=>Cell.new(${mode}.${initial}))
export enum ${mode}{${entries.join(", ")}}
export type ${helper}=[${mode}]
export const ${helper}={
    with(mode:${mode}):${helper}{
        return [${key}.with(c=>c.replace(mode))]
    },
    drop(self:${helper}){
        ${key}.with(c=>c.set(self[0]))
    }
}
`;
  checkSimilarity(owner.file,rust,ts);
  return {spec:ctx.provide(owner,"rtn",ts),helper,mode,value};
}

// A family of records referring to one another through optional, shared
// queues. Parse all named fields using the callback record type reader.
// Constructors are checked against the fields before publishing anything.
import {implementationItems} from "./associated-impl-syntax";
import {externalParams,fieldType} from "./callback-records";
import {inside,print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import {indent} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {latchProtocol,tableApi} from "./thread-stores";
import {need} from "./traversal-model";

function dependencies(ctx:RecordIndex,a:Captures){
  const {scope}=ctx;
  const native=(name:string,id:string,resolved=id)=>{
    const b=scope.find([name]);
    need(b&&(b.external===id||b.owner.registry&&b.owner.id+"::"+b.name===resolved),"latch dependency "+name);
  };
  native("Mutex","parking_lot::Mutex","parking_lot::mutex::Mutex");
  native("Condvar","parking_lot::Condvar","parking_lot::condvar::Condvar");
  native("HashTable","hashbrown::hash_table::HashTable","hashbrown::table::HashTable");
  native("Hash","core::hash::Hash");
  native("Debug","core::fmt::Debug");
  native("NonZero","core::num::nonzero::NonZero");
  native("Arc","alloc::rcs::arc::Arc");
  need(scope.primitive("u64")&&["Vec","Some","Option","None","Copy","Clone","Eq","PartialEq","Default"].every(k=>scope.prelude(k)),
    "latch prelude");
  const span=binding(scope,"Span","struct"),tag=binding(scope,a.tag[0],"enum"),store=binding(scope,a.store[0],"enum");
  same(scope,"rustc_span::Span",span);
  signature(span.owner,"pub struct Span(u64);");
  same(scope,"crate::queries::"+tag.name,tag);
  need(externalParams(tag)===1,"tagged key");
  same(scope,"rustc_data_structures::sharded::"+store.name,store);
  const api=tableApi(ctx,store.owner,store.name);
  ctx.provide(scope,"imports",`export { Arc, NonZero, Mutex, HashTable, Option, Vec, Some, None, type u64, type u64 as Span } from "@rc2ts/sync";
export { ${store.name} } from ${JSON.stringify(api.spec)};
declare const marker: unique symbol;
export type Condvar = { readonly [marker]: "parking_lot::Condvar" };
export type ${tag.name}<T> = { readonly [marker]: readonly [${JSON.stringify(tag.owner.id+"::"+tag.name)}, T] };
`);
}

export function latchRecords(tokens:Row,get:()=>RecordIndex){
  if(!["HashTable","Mutex","Condvar","NonZero","Arc","Default"].every(k=>tokens.includes(k)))return;
  const a=latchProtocol(tokens.filter(t=>!t.startsWith("//")));
  if(!a)return;
  const ctx=get(),plan=implementationItems(tokens,["struct","impl","enum"]);
  need(plan,"record layout");
  const {items,notes}=plan;
  const arities=new Map<string,number>([["Span",0],["Arc",1],["Mutex",1],["Condvar",0],["Option",1],["Vec",1],["HashTable",1]]);
  for(const key of ["idType","job","status","state","frame","cycle","waiter","latchType","store","tag"]){
    const id=typeName(a[key][0]);
    need(!arities.has(id)&&id!==a.k[0]&&id!==a.lt[0],"duplicate type");
    arities.set(id,key==="idType"?0:key==="state"?2:1);
  }
  const ts=[...notes(1),print(a,`import { NonZero, Arc, Condvar, Mutex, HashTable, @store, Span, @tag, Option, Vec, Some, None, u64 } from `)+
    JSON.stringify(ctx.relative(ctx.scope,"imports"))+";",""];
  const write=(i:number,text:string)=>ts.push(...notes(items[i].at+1),print(a,text));
  const record=(i:number,key:string,body:Row)=>{
    const extra=key==="state",names=new Map(arities);
    if(extra)names.set(typeName(a.k[0]),0);
    const parse=fieldType(a,names,false);
    write(i,"export interface @"+key+(extra?"<@lt, @k> {":"<@lt> {"));
    const item=items[i],fields=recordFields(inside(body));
    let pos=item.at+item.d.row.indexOf("{")+1;
    for(const part of parts(inside(body))){
      const f=fields.get(part[1]);
      need(part[0]==="pub"&&f&&!f.initial&&f.type.length+3===part.length,"public queue fields");
      ts.push(indent([...notes(pos+1),f.name+": "+parse(f.type)+","].join("\n")));
      pos+=part.length+1;
    }
    ts.push("}");
  };
  write(0,"export type @idType = readonly [NonZero<u64>];\n");
  record(1,"job",a.properties);
  write(2,`export class @job<@lt> {
    static new<@lt>(@id: @idType, @span: Span, @parent: Option<@idType>): @job<@lt> {
        return { @id, @span, @parent, @latch: None };
    }
}
`);
  write(3,'export type @status<@lt> = { @started: @job<@lt> } | "@poisoned";\n');
  record(4,"state",a.storage);
  write(5,`export class @state<@lt, @k> {
    static default<@lt, @k>(): @state<@lt, @k> {
        return { @active: @store.default(HashTable) };
    }
}
`);
  record(6,"frame",a.item);
  record(7,"cycle",a.stack);
  record(8,"waiter",a.request);
  record(9,"latchType",a.queue);
  write(10,`export class @latchType<@lt> {
    static new<@lt>(): @latchType<@lt> {
        return { @waiters: Arc.new(Mutex.new(Some(Vec.new()))) };
    }
}`);
  dependencies(ctx,a);
  return [...ts,...notes(Infinity),""].join("\n");
}

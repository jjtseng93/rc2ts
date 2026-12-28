// A slot containing Option<T> can be taken at most once. Track the Rust
// type name separately from the payload so errors remain exact even after
// ownership has passed to a different caller.
import {implementationItems} from "./associated-impl-syntax";
import {bind,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import {members} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function inputs(ctx:RecordIndex){
  const {scope}=ctx,lock=binding(scope,"RwLock","struct"),s=lock.owner;
  same(scope,"crate::sync::RwLock",lock);
  // Blocking reads and writes, with a nonblocking try_write for take.
  signature(s,"const ERROR_CHECKING:bool=false;");
  signature(s,"pub struct RwLock<T>(parking_lot::RwLock<T>);");
  signature(s,"impl<T>RwLock<T>{#[inline(always)]pub fn new(inner:T)->Self{RwLock(parking_lot::RwLock::new(inner))}");
  signature(s,"pub fn try_write(&self)->Result<WriteGuard<'_,T>,()>{self.0.try_write().ok_or(())}");
  for(const [kind,borrow,op] of [["Read","borrow","read"],["Write","borrow_mut","write"]]){
    const result=kind+"Guard<'_,T>";
    signature(s,"pub fn "+borrow+"(&self)->"+result+"{self."+op+"()}");
    signature(s,'pub fn '+op+'(&self)->'+result+'{if ERROR_CHECKING{self.0.try_'+op+
      '().expect("lock was already held")}else{self.0.'+op+'()}}');
    for(const mapped of ["","Mapped"]){
      const name=mapped+kind+"Guard",alias=mapped+"RwLock"+kind+"Guard",g=scope.find([name]);
      need(g&&g.name===alias&&sameBinding(s.find([name]),g)&&
        (g.external==="parking_lot::"+alias||g.owner.registry&&g.owner.id==="parking_lot::rwlock"),"guard "+name);
    }
  }
  const stable=binding(scope,"StableHash","trait"),owner=stable.owner,hasher=scope.find(["StableHasher"]);
  same(scope,"crate::stable_hash::StableHash",stable);
  same(scope,"StableHashCtxt",binding(owner,"StableHashCtxt","trait"));
  need(hasher&&sameBinding(owner.find(["StableHasher"]),hasher)&&hasher.name==="StableSipHasher128"&&
    (hasher.external==="rustc_stable_hash::StableSipHasher128"||
      hasher.fixedAlias&&hasher.owner.registry&&hasher.owner.id==="rustc_stable_hash::hashers"),"stable hasher");
  signature(owner,"pub trait StableHash{fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher);}");
  need(scope.primitive("bool")&&["Option","Some","panic","Debug"].every(k=>scope.prelude(k))&&!scope.macro(["panic"])&&
    scope.find(["std","any","type_name"])?.external==="core::any::type_name","slot type and panic");
  ctx.provide(scope,"imports",`export { type Typed, type MappedReadGuard, MappedWriteGuard, ReadGuard, WriteGuard, RwLock, panicDisplay as panic, Option, Some, type bool } from "@rc2ts/sync";
export { std } from "@rc2ts/flow";
declare const rust: unique symbol;
export type StableHasher = { readonly [rust]: "rustc_stable_hash::hashers::StableSipHasher128" };
export type StableHashCtxt = { readonly [rust]: "${owner.id}::StableHashCtxt" };
export interface StableHash {
    stable_hash<Hcx extends StableHashCtxt>(hcx: Hcx, hasher: StableHasher): void;
}
`);
}

function message(row:Row,formatted=false){
  const text=stringToken(row[0]);
  need(text!==undefined&&(!formatted||text.match(/[{}]/g)?.join("")==="{}"&&text.includes("{}")),"slot diagnostic");
  return JSON.stringify(text);
}

type Getter={name:string;method:string;ts:string};
function getter(row:Row,a:Captures,write:boolean):Getter|undefined{
  const guard=write?"WriteGuard":"ReadGuard",method=write?"borrow_mut":"borrow",ref=write?"as_mut":"as_ref";
  const h=bind(row,`
    #[track_caller]pub fn @name(&self)->Mapped${guard}<'_,@t>{
      let @local=self.@field.${method}();
      if @local.is_none(){panic!(@@text,std::any::type_name::<@t>());}
      ${guard}::map(@local,|@item|@item.${ref}().unwrap())
    }`,a);
  if(!h)return;
  need(!["std","panic",guard].includes(h.local[0]),"guard shadowing");
  const ts=print(h,`@name(): Mapped${guard}<@t> {
    using @local = this.@field.${method}();
    if (@local.is_none()) {
        panic(`)+message(h.text,true)+print(h,`, std.any.type_name(this.@field.type));
    }
    return ${guard}.map(@local, @item => @item.${ref}().unwrap());
}`);
  return {name:h.name[0],method,ts};
}
function slotMethod(row:Row,a:Captures):Getter{
  const create=bind(row,"pub fn new(@arg:@t)->Self{@slot{@field:RwLock::new(Some(@arg))}}",a);
  if(create)return {name:"new",method:"new",ts:print(create,`static new<@t extends Typed>(@arg: @t): @slot<@t> {
    return new @slot(RwLock.new(Some(@arg)));
}`)};
  const access=getter(row,a,false)??getter(row,a,true);
  if(access)return access;
  const take=bind(row,`#[track_caller]pub fn @name(&self)->@t{
    let @lock=&mut *self.@field.try_write().expect(@@busy);
    let @local=@lock.take();@local.expect(@@empty)
  }`,a);
  if(take)return {name:take.name[0],method:"take",ts:print(take,`@name(): @t {
    using @lock = this.@field.try_write().expect(`)+message(take.busy)+print(take,`);
    let @local = @lock.take();
    return @local.expect(`)+message(take.empty)+");\n}"};
  const test=read(row,`#[rustc_lint_untracked_query_information]pub fn @name(&self)->bool{
    self.@field.borrow().is_none()
  }`,a);
  return {name:test.name[0],method:"check",ts:print(test,`@name(): bool {
    using borrow = this.@field.borrow();
    return borrow.is_none();
}`)};
}

export function borrowedSlots(tokens:Row,get:()=>RecordIndex){
  if(!["RwLock","MappedReadGuard","StableHash","type_name","try_write","take"].every(n=>tokens.includes(n)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.length!==3)return;
  const {items,notes}=plan,[record,methods,trait]=items;
  const a=bind(record.d.row,"#[derive(Debug)]pub struct @slot<@t>{@field:RwLock<Option<@t>>,}");
  if(!a)return;
  const row=methods.d.row,open=row.indexOf("{");
  read(row.slice(0,open),"impl<@t>@slot<@t>",a);
  const ctx=get(),imports=plan.groups.flat().map(u=>u.local);
  for(const u of plan.groups.flat()){
    const b=ctx.scope.find([u.local]);
    need(!u.glob&&!u.selfImport&&b&&sameBinding(ctx.scope.find(u.path),b),"slot import "+u.local);
  }
  const support=["StableHash","StableHashCtxt","StableHasher","MappedReadGuard","MappedWriteGuard","ReadGuard","RwLock","WriteGuard"];
  need(imports.length===support.length&&support.every(k=>imports.includes(k)),"guard imports");
  imports.push("Option","Some","panic","std","bool","Typed");
  const distinct=[...imports,...[a.slot,a.t,a.field].map(r=>typeName(r[0]))];
  need(new Set(distinct).size===distinct.length,"slot identifiers");
  const lines=[...notes(1),"import { "+imports.join(", ")+" } from "+JSON.stringify(ctx.relative(ctx.scope,"imports"))+";","",
    ...notes(record.at+1),print(a,`export class @slot<@t extends Typed> {
    private constructor(private @field: RwLock<Option<@t>>) {}
`)];
  const access=new Set<string>(),names=new Set(["constructor",a.field[0],"stable_hash"]);
  let pos=methods.at+open+1;
  for(const d of members(row,open)){
    const m=slotMethod(d.row,a);
    need(!names.has(m.name),"duplicate slot method");
    names.add(m.name);
    if(m.method==="borrow")access.add(m.name);
    lines.push(...notes(pos+1).map(indent),indent(m.ts),"");
    pos+=d.row.length;
  }
  const h=read(trait.d.row,`
    impl<@t:StableHash>StableHash for @slot<@t>{
      fn stable_hash<@c:StableHashCtxt>(&self,@cx:&mut @c,@hasher:&mut StableHasher){
        self.@read().stable_hash(@cx,@hasher);
      }
    }`,a);
  need(access.has(h.read[0])&&h.c[0]!==a.t[0]&&h.cx[0]!==h.hasher[0]&&![h.cx[0],h.hasher[0]].includes("value"),
    "stable hash receiver");
  lines.push(...notes(Infinity).map(indent),print(h,`    stable_hash<@c extends StableHashCtxt>(this: @slot<@t & StableHash>, @cx: @c, @hasher: StableHasher) {
        using value = this.@read();
        value.value.stable_hash(@cx, @hasher);
    }
}
`));
  inputs(ctx);
  return lines.join("\n");
}

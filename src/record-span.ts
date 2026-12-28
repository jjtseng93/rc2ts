// Generic extension methods which send a value and then its formatted
// source location to an existing caller-owned recorder.
import {read,type Captures} from "./choice-head";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {find,inputMethod,same} from "./query-contract";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(row:Row){
  const method="fn @method<@gen>(&mut self,@map:&@source,@arg:@gen,@span:crate::Span) where @gen:Borrow<str>+Into<String>";
  const a=read(row,`
    pub trait @traitName { ${method}; }
    impl @traitName for @receiver<'_>{
      ${method},{
        self.@write(@arg);
        self.@write(@map.@display(@span,@flags::@flag));
      }
    }`);
  const names=new Set(["Arg","Receiver","crate","self","prototype","constructor"]);
  for(const [,[k]] of Object.entries(a)){
    const name=typeName(k);
    need(!names.has(name),"shadowed recorder binding "+name);
    names.add(name);
  }
  return {a};
}

function inputs(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope,receiver=find(s,a.receiver[0]),map=find(s,a.source[0]),scope=find(s,a.flags[0]);
  const names=new Set(["Borrow",receiver.name,map.name,scope.name]);
  for(const u of d.uses){
    const b=s.find(u.path);
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local)&&
      b&&sameBinding(s.find([u.local]),b),"event recorder import "+u.local);
  }
  const borrow=s.find(["Borrow"]);
  need(!names.size&&!d.modules.length&&s.primitive("str")&&s.prelude("Into")&&s.prelude("String")&&
    borrow?.external==="core::borrow::Borrow"&&sameBinding(receiver.owner.find(["Borrow"]),borrow)&&
    receiver.owner.prelude("Into")&&receiver.owner.prelude("String"),"event argument types");
  same(map.owner,scope.name,scope);
  same(map.owner,"Span",find(s,"crate::Span"));
  const flag=a.flag[0],value=scope.flags?.values.get(flag);
  need(value&&/^1 << \d+$/.test(value),"expected single verified display scope");
  inputMethod(ctx,receiver.owner,`impl ${receiver.name}<'_>`,`fn ${a.write[0]}<@A>(&mut self,@x:@A)where @A:Borrow<str>+Into<String>,`);
  inputMethod(ctx,map.owner,"impl "+map.name,`fn ${a.display[0]}(&self,@x:Span,@m:${scope.name})->String`);
  return ctx.provide(s,"imports",`export class Receiver<T> {
    constructor(readonly self: T) {}
}
export type Arg = string | { borrow(): string; into(): string };
export namespace crate {
    export type Span = { readonly lo: number; readonly hi: number };
}
export interface ${receiver.name} {
    ${a.write[0]}<A extends Arg>(event_arg: A): void;
}
export const ${scope.name} = { ${flag}: ${value} } as const;
export interface ${map.name} {
    ${a.display[0]}(sp: crate.Span, display_scope: number): string;
}
`);
}

export function recordSpan(tokens:Row,get:()=>RecordIndex){
  if(tokens.filter(k=>k==="fn").length!==2||!["Borrow","str","Into","String","trait","impl","Span"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar);
  const path=inputs(get(),d,a);
  return emit`import { Arg, Receiver, @receiver, @flags, @source, crate } from ${JSON.stringify(path)};

${notes(0,"trait")}export interface @traitName {
${notes(4,"fn")}    @method<@gen extends Arg>(@map: @source, @arg: @gen, @span: crate.Span): void;
}

${notes(0,"impl")}export class @traitName extends Receiver<@receiver> {
    @method<@gen extends Arg>(@map: @source, @arg: @gen, @span: crate.Span) {
        let self = this.self;
        self.@write(@arg);
        self.@write(@map.@display(@span, @flags.@flag));
    }
}
${notes(0)}`;
}

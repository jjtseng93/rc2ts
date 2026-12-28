// Compile scalar operations from the selected impl bodies. Empty modules and
// the other children of a provider are not dependencies of its private types.
import {basename} from "node:path";
import {sections,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {testProviderTokens,type RecordScope,type RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

export function scalarTypes(scope:RecordScope,types:Row,prelude:Row){
  for(const t of types)need(scope.primitive(t),"primitive "+t);
  for(const p of prelude)need(scope.prelude(p),"prelude "+p);
}
export function localModule(scope:RecordScope,key=""){
  return "./"+basename(scope.file,".rs")+(key?"."+key:"");
}
export function members(row:Row,head:string,names:Capture){
  const open=row.indexOf("{");
  requireShape(row.slice(0,open),head,names);
  const set=sections(row.slice(open+1,-1));
  need(!set.imports.length&&row.at(-1)==="}","impl members");
  return set.items.map(i=>i.body);
}

const cursorOps=["advance","next","before","after","between","after_cp","seek_cp","seek"];

type Method={name:string; params:string; returns:string; args:string; copy:boolean; text:string};

// Keep the lexical captures for method-local names out of adjacent methods.
// A by-value call on a Copy struct gets a separate cursor. An &mut call
// operates on the caller's instance. Both use the same UTF-8 allocation.
function operation(row:Row,a:Capture){
  const b={...a},header=(syntax:string,code:string,returns:string,params="",args=""):Method|undefined=>{
    const trial={...b};
    if(!shape(row,syntax,trial))return;
    for(const key of cursorOps)if(trial[key])a[key]=trial[key];
    const name=typeName(row[1]);
    return {name,params:substitute(params,trial),args:substitute(args,trial),returns:substitute(returns,trial),
      copy:row[3]==="mut"&&row[4]==="self",text:substitute(code,trial).replace("{cp: cp, self}","{cp, self}")};
  };
  const result=
    header(`fn @advance(mut self) -> Option<@cursor<'@life>> {
      match self.@seek_cp(){true=>Some(self), false=>None,}
    }`,`    @advance(self): Option<@cursor> {
        return match(self.@seek_cp(), { true: Some(self), false: None });
    },`,"Option<@cursor>") ??
    header(`fn @next(mut self) -> Option<(char,@cursor<'@life>)> {
      let @cp=self.@after_cp()?; self.@seek(@cp.len_utf8()); Some((@cp,self))
    }`,`    @next(self): Option<{cp:char,self:@cursor}> {
        let @cp = self.@after_cp();
        if (!@cp) return None;
        self.@seek(@cp.len_utf8());
        return Some({cp: @cp, self});
    },`,"Option<{cp:char,self:@cursor}>") ??
    header("fn @before(&self)->&'@life str { &self.@s[0..self.@at] }",
      `    @before(self): str {
        return self.@s.slice(0, self.@at);
    },`,"str") ??
    header("fn @after(&self)->&'@life str { &self.@s[self.@at..] }",
      `    @after(self): str {
        return self.@s.slice(self.@at);
    },`,"str") ??
    header(`fn @between(&self,@until:@cursor<'@life>)->Option<&'@life str> {
      if !@same(self.@s,@until.@s){None} else {
        use std::cmp::{max,min}; let @beg=min(self.@at,@until.@at);
        let @end=max(self.@at,@until.@at); Some(&self.@s[@beg..@end])
      }
    }`,`    @between(self, @until: @cursor): Option<str> {
        if (!@same(self.@s, @until.@s)) {
            return None;
        } else {
            let { max, min } = std.cmp;
            let @beg = min(self.@at, @until.@at);
            let @end = max(self.@at, @until.@at);
            return Some(self.@s.slice(@beg, @end));
        }
    },`,"Option<str>","@until: @cursor","@until") ??
    header("fn @after_cp(&self)->Option<char>{ self.@after().chars().next() }",
      `    @after_cp(self): Option<char> {
        return self.@after().chars().next();
    },`,"Option<char>") ??
    header(`fn @seek_cp(&mut self)->bool{
      match self.@after().chars().next(){ Some(@c)=>{self.@at+=@c.len_utf8();true} None=>false,}
    }`,`    @seek_cp(self): bool {
        let @c = self.@after().chars().next();
        if (@c) {
            self.@at += @c.len_utf8();
            return true;
        }
        return false;
    },`,"bool") ??
    header("fn @seek(&mut self,@bytes:usize){self.@at+=@bytes;}",
      `    @seek(self, @bytes: usize) {
        self.@at += @bytes;
    },`,"void","@bytes: usize","@bytes");
  need(result,"unsupported scalar cursor operation "+row[1]);
  return result;
}

function debug(row:Row,a:Capture){
  const literal=row.find(t=>t.startsWith('"'));
  need(literal&&/^"[a-zA-Z_][a-zA-Z_0-9]*\(\{:\?\} \| \{:\?\}\)"$/.test(literal),"cursor Debug pattern");
  const b={...a};
  requireShape(row,`fn fmt(&self,@out:&mut std::fmt::Formatter<'_>)->std::fmt::Result {
    write!(@out,${literal},self.@before(),self.@after())
  }`,b);
  const out=typeName(b.out);
  return {name:"fmt",params:out+": std.fmt.Formatter",args:out,returns:"std.fmt.Result",copy:false,
    text:substitute(`    fmt(self, @out: std.fmt.Formatter): std.fmt.Result {
        return write(@out, ${literal}, self.@before(), self.@after());
    },`,b)};
}

function cursorApi(a:Capture,methods:Method[],path:string){
  const receivers=methods.map(m=>"    "+m.name+"("+m.params+"): "+m.returns+";");
  const calls=methods.map(m=>"    "+m.name+"(self: @cursor"+(m.params?", "+m.params:"")+"): "+m.returns+";");
  const wrappers=methods.map(m=>{
    const args=[m.copy?"this.copy()":"this",...(m.args?[m.args]:[])];
    return "    "+m.name+"("+m.params+") { return this.methods."+m.name+"("+args.join(", ")+"); }";
  });
  return substitute(`import type { @cursor } from ${JSON.stringify(path)};
import { type bool, type usize, type Option } from "$rc2ts/compat";
import { Utf8View as str, ScalarChar as char } from "$rc2ts/flow";
export { str, char, type bool, type usize, type Option };
export { Some, None } from "$rc2ts/compat";
export { matchBool as match, writeSlices as write } from "$rc2ts/flow";
export namespace std {
    export const cmp = Math;
    export namespace fmt {
        export type Formatter = import("$rc2ts/compat").fmt.Formatter;
        export type Result = import("$rc2ts/compat").fmt.Result;
    }
}
export interface Impl {
${receivers.join("\n")}
}
interface Methods {
    @new_at(@s: str, @at: usize): { @s: str; @at: usize };
${calls.join("\n")}
}
class Cursor implements @cursor {
    constructor(private readonly methods: Methods, public @s: str, public @at: usize) {}
    private copy() { return new Cursor(this.methods, this.@s, this.@at); }
${wrappers.join("\n")}
}
export function impl(methods: Methods) {
    return {
        @new_at(@s: str, @at: usize): @cursor {
            let value = methods.@new_at(@s, @at);
            return new Cursor(methods, value.@s, value.@at);
        }
    };
}
`,a).replaceAll("$rc2ts","@rc2ts");
}

function cursorCode(ctx:RecordIndex,scope:RecordScope,a:Capture,tokens:Row,key:string){
  scalarTypes(scope,["str","bool","char","usize"],["Option","Some","None","Copy","Clone","write"]);
  for(const [path,kind,owner] of [["std::cmp::max","fn","core::cmp"],["std::cmp::min","fn","core::cmp"],
    ["std::fmt::Debug","trait","core::fmt"]]){
    const item=scope.find(path.split("::"));
    need(item&&item.kind===kind&&item.owner.id===owner&&!item.owner.local,"cursor dependency "+path);
  }
  const {items,imports}=sections(tokens);
  need(!imports.length&&items.length===4,"expected a cursor, inherent methods, formatter, and equality predicate");
  const [record,operations,display,equality]=items;
  requireShape(record.body,"#[derive(Clone,Copy)]struct @cursor<'@life>{@s:&'@life str,pub @at:usize,}",a);
  const rows=members(operations.body,"impl<'@life>@cursor<'@life>",a);
  const constructor=rows.findIndex(r=>r[3]===a.s);
  need(constructor>=0&&rows.length===cursorOps.length+1,"cursor constructor");
  requireShape(rows.splice(constructor,1)[0],
    "fn @new_at(@s:&'@life str,@at:usize)->@cursor<'@life>{@cursor{@s,@at}}",a);
  requireShape(equality.body,`fn @same(@left:&str,@right:&str)->bool {
    @left.as_bytes().as_ptr()==@right.as_bytes().as_ptr() && @left.len()==@right.len()
  }`,a);
  const methods=rows.map(row=>operation(row,a));
  distinct([a.new_at,a.s,a.at,...methods.map(m=>m.name),"fmt","copy","methods"]);
  need(cursorOps.every(k=>methods.some(m=>m.name===a[k])),"missing scalar operation");
  const debugFns=members(display.body,"impl std::fmt::Debug for @cursor<'_>",a);
  need(debugFns.length===1,"cursor Debug");
  methods.push(debug(debugFns[0],a));
  const ts=substitute(`import { impl, Impl, match, str, char, bool, usize, Option, Some, None, std, write } from ${JSON.stringify(localModule(scope,key?key+"_api":"api"))};

export interface @cursor extends Impl {
    @s: str,
    @at: usize,
}
export const @cursor = impl({
    @new_at(@s: str, @at: usize) {
        return {@s, @at};
    },
${methods.map(m=>m.text).join("\n")}
});
function @same(@left: str, @right: str): bool {
    return @left.as_bytes().as_ptr() === @right.as_bytes().as_ptr() && @left.len() === @right.len();
}
`,a);
  checkSimilarity(scope.id+"::"+a.cursor,tokens.join(" "),ts);
  if(scope===ctx.scope||key)ctx.provide(scope,key?key+"_api":"api",cursorApi(a,methods,localModule(scope,key)));
  return ts;
}

export function cursorProjection(ctx:RecordIndex,scope:RecordScope,a:Capture){
  // An active parent is an ordinary ES module cycle. The index returns an
  // empty string in that case. Only use a projection if the parent cannot
  // be emitted, e.g. when translating just a child into a new directory.
  const active=ctx.load(scope);
  const key=active===undefined?"cursor":"";
  const ts=cursorCode(ctx,scope,a,testProviderTokens(scope),key);
  if(active===undefined)ctx.provide(scope,key,ts);
  else need(!active||active.includes("export const "+a.cursor+" = impl({"),"incompatible scalar provider");
  return ctx.relative(scope,key);
}

export function scalarNamespace(input:Row,ctx:RecordIndex){
  const {items,imports,header,footer}=sections(input),scope=ctx.scope;
  const modules:Row=[],body:Row=[],names=new Set<string>(),notes:Row=[];
  need(!imports.length,"cursor namespace imports");
  for(const item of items){
    const a:Capture={};
    if(shape(item.body,"pub(crate) mod @name;",a)){
      const name=typeName(a.name),child=scope.child(name);
      need(child?.local&&!names.has(name)&&ctx.load(child)!==undefined,"scalar child "+name);
      names.add(name);
      modules.push(...item.docs,...item.comments,"export * as "+name+" from "+JSON.stringify(ctx.relative(child))+";");
    }else{
      body.push(...item.body);
      notes.push(...item.docs,...item.comments);
    }
  }
  const a:Capture={};
  const ts=cursorCode(ctx,scope,a,body,"");
  need(!names.has(a.cursor),"cursor name collision");
  return [...header,...modules,"",...notes,ts.trimEnd(),...footer,""].join("\n");
}

// Profiled sessions, path pairs and command-line reports. Consumer imports
// share the real enum and canonicalization provider with the other drivers.
import {implementationItems} from "./associated-impl-syntax";
import {bind,print,read} from "./choice-head";
import {flagGroups} from "./flag-groups";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {verifyInputs} from "./path-inputs";
import {inputMethod,same} from "./query-contract";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {oncePredicate} from "./verify-inputs";

const q=JSON.stringify;
function inputs(ctx:RecordIndex,canonical:string,kind:string,has:string){
  const s=ctx.scope,session=binding(s,"Session","struct"),guard=binding(s,"VerboseTimingGuard","struct");
  const prof=binding(session.owner,"SelfProfilerRef","struct"),lib=binding(s,kind,"enum");
  const helper=binding(s,canonical,"fn"),provider=verifyInputs(helper.owner,canonical);
  same(s,"crate::session::Session",session);
  same(s,"rustc_structures::"+kind,lib);
  same(s,"rustc_fs_util::"+canonical,helper);
  same(s,"rustc_data_structures::profiling::VerboseTimingGuard",guard);
  same(prof.owner,"VerboseTimingGuard",guard);
  signature(session.owner,"pub prof:SelfProfilerRef,");
  inputMethod(ctx,prof.owner,"impl SelfProfilerRef","fn verbose_generic_activity(&self,@event:&'static str)->VerboseTimingGuard<'_>");
  inputMethod(ctx,guard.owner,"impl<'a>VerboseTimingGuard<'a>","fn run<@r>(self,@f:impl FnOnce()->@r)->@r");
  inputMethod(ctx,lib.owner,"impl "+kind,"fn "+has+"(&self)->bool");
  need(s.find(["PathBuf"])?.external==="std::path::PathBuf"&&
    s.find(["std","env","args_os"])?.external==="std::env::args_os"&&
    ["Option","String","Vec","Some","None","FnOnce","format"].every(id=>s.prelude(id))&&
    ["bool","str"].every(id=>s.primitive(id))&&!s.macro(["format"]),"session primitives");
  for(const id of ["StableHash","Encodable","Decodable"]){
    const macro=s.macro([id]);
    need(macro?.owner.id==="rustc_macros"&&macro.name===id,"unresolved derive "+id);
  }
  ctx.provide(s,"imports",`import type { static_str } from "@rc2ts/host";
import type { Decodable, Encodable, StableHash } from "@rc2ts/derive/rustc_macros";
export { os as std, ArgSlice as str, type PathBuf, type String, Option, Vec, Some, None, type bool, type static_str } from "@rc2ts/host";
export { OnceLock } from "@rc2ts/sync";
export { ${canonical} } from ${q(ctx.provide(provider.scope,provider.id,provider.ts))};
export { ${kind}Value as ${kind} } from ${q(ctx.link(lib.owner))};
export interface VerboseTimingGuard extends Disposable { run<R>(f: () => R): R; }
export interface SelfProfilerRef { verbose_generic_activity(what: static_str): VerboseTimingGuard; }
`);
}

export function sessionTools(tokens:Row,get:()=>RecordIndex){
  if(!["args_os","verbose_generic_activity","OnceLock","PathBuf","split_once"].every(x=>tokens.includes(x)))return;
  const layout=implementationItems(tokens,["struct","impl","fn"]);
  if(!layout||layout.items.length!==7)return;
  const {items,notes}=layout,t=tokens.filter(x=>!x.startsWith("//"));
  const u=bind(t.slice(0,items[0].at),`
    use std::path::PathBuf;
    use std::sync::OnceLock;
    use rustc_data_structures::profiling::VerboseTimingGuard;
    use rustc_fs_util::@canonical;
    use rustc_macros::{Decodable,Encodable,StableHash};
    use rustc_structures::@kind;
    use crate::session::Session;
  `);
  if(!u)return;
  const rows=items.map(x=>x.d.row);
  const timer=read(rows[0],`impl Session {
    pub fn @timer(&self,@label:&'static str)->VerboseTimingGuard<'_>{
      self.prof.verbose_generic_activity(@label)
    }
    pub fn @time<@r>(&self,@what:&'static str,@f:impl FnOnce()->@r)->@r{
      self.prof.verbose_generic_activity(@what).run(@f)
    }
  }`);
  const lib=read([...rows[1],...rows[2]],`
    #[derive(Clone,Debug,PartialEq,Eq,PartialOrd,Ord,Hash,Encodable,Decodable)]
    #[derive(StableHash)]
    pub struct @lib{
      pub @name:String,pub @alias:Option<String>,pub @tag:@kind,pub @flag:Option<bool>,
    }
    impl @lib{
      pub fn @has(&self)->bool{self.@flag.is_some()||self.@tag.@check()}
    }`,u);
  const path=read([...rows[3],...rows[4]],`
    #[derive(Clone,Debug,PartialEq,Eq,PartialOrd,Ord)]
    pub struct @pair{@first:Option<PathBuf>,@second:PathBuf,}
    impl @pair{
      pub fn @create(@path:PathBuf)->Self{
        Self{@first:@canonical(&@path).ok(),@second:@path}
      }
      pub fn @first(&self)->&PathBuf{self.@first.as_ref().unwrap_or(self.@second())}
      pub fn @second(&self)->&PathBuf{&self.@second}
    }`,u);
  for(const [env,keys] of [[timer,"timer time"],[timer,"what f"],[lib,"name alias tag flag has"],[path,"first second"]] as const){
    const ids=keys.split(" ").map(k=>typeName(env[k][0]));
    need(ids.length===new Set(ids).size&&!ids.includes("constructor"),"conflicting class members");
  }
  const ctx=get(),scope=ctx.scope;
  const once=binding(scope,rows[6][2],"fn");
  need(once.owner===scope&&rows[6].join(" ")===scope.source().items.get(once.name)?.row.join(" "),"changed cached predicate");
  const predicate=oncePredicate(ctx,once);
  inputs(ctx,typeName(u.canonical[0]),typeName(u.kind[0]),typeName(lib.check[0]));
  const note=(at:number,spaces=0)=>notes(at).map(t=>" ".repeat(spaces)+t+"\n").join("");
  const intro=print(u,`import { PathBuf, OnceLock, VerboseTimingGuard, @canonical, @kind, SelfProfilerRef, std, bool, Option, String, Vec, str, static_str, Some, None } from `)+q(ctx.relative(scope,"imports"))+";\n\n";
  const timing=note(items[0].at+1)+print(timer,`export class Session {
    constructor(readonly prof: SelfProfilerRef) {}

    @timer(@label: static_str): VerboseTimingGuard {
        return this.prof.verbose_generic_activity(@label);
    }

`)+note(items[1].at,4)+print(timer,`    @time<@r>(@what: static_str, @f: () => @r): @r {
        return this.prof.verbose_generic_activity(@what).run(@f);
    }
}

`);
  const library=note(items[1].at+1)+print(lib,`// #[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Encodable, Decodable)]
// #[derive(StableHash)]
export type @lib = ReturnType<typeof @lib>;
export const @lib = (@name: String, @alias: Option<String>, @tag: @kind, @flag: Option<bool>) => ({
    @name, @alias, @tag, @flag,
    @has(): bool {
        return Option(this.@flag).is_some() || this.@tag.@check();
    }
});

`);
  const paths=note(items[3].at+1)+print(path,`// #[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
export class @pair {
`)+note(items[4].at,4)+print(path,`    private constructor(private _@first: Promise<Option<PathBuf>>, private _@second: PathBuf) {}

    static @create(@path: PathBuf) {
        return new @pair(@canonical(@path).ok(), @path);
    }

    async @first() {
        return (await this._@first) ?? this.@second();
    }

    @second(): PathBuf {
        return this._@second;
    }
}

`);
  const flags=note(items[5].at+1)+flagGroups(rows[5],(n,k)=>note(items[5].at+n,k));
  const leading=note(items[6].at+1),body=predicate.body.replace("    return ",()=>note(Infinity,4)+"    return ");
  return intro+timing+library+paths+flags+"\n"+leading+body;
}

// Borrowed snapshot maps whose cache hits clone a payload, whose terminal
// states are unit variants and whose completion condition uses an enum.
import {inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {cacheLayout,cacheSources} from "./projection-inputs";
import {members} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function literal(a:Captures,key:string){
  const text=stringToken(a[key][0]);
  need(text!==undefined,"logging literal");
  return JSON.stringify(text);
}

export function projectionCache(tokens:Row,index:()=>RecordIndex){
  if(!["SnapshotMapStorage","SnapshotMapRef","Rollback","EvaluationResult","PredicateObligations","InferCtxtUndoLogs"]
    .every(t=>tokens.includes(t)))return;
  const {imports,header,items,footer}=sections(tokens);
  read(imports,`use rustc_data_structures::snapshot_map::{self,SnapshotMapRef,SnapshotMapStorage};
    use rustc_data_structures::undo_log::Rollback;
    use rustc_macros::TypeVisitable;
    use rustc_middle::traits::EvaluationResult;
    use rustc_middle::ty;
    use tracing::{debug,info};
    use super::PredicateObligations;
    use crate::infer::snapshot::undo_log::InferCtxtUndoLogs;`);
  const ctx=index(),src=cacheSources(ctx);
  const out=[...header,`import * as snapshot_map from "${src.map}";
import { row, withFrom, PredicateObligations, clone, Loaded, Unit, unit, InternedKey, storage, debug, info, Option, None, Some, assert, Result, Ok, Err } from "@rc2ts/snapshot";
import { EvaluationResult, EvaluationResultImpl } from "${src.select}";
import type * as ty from "${src.input}";
import { InferCtxtUndoLogs, impl_from } from "${src.log}";
`];
  function next(pattern:string,env:Captures={}){
    const part=items.shift();
    need(part,pattern);
    out.push(...part.docs,...part.comments);
    return read(part.body,pattern,env);
  }
  const a=next("pub(crate) type UndoLog<'tcx>=snapshot_map::UndoLog<@key<'tcx>,@entry<'tcx>>;");
  const {key,entry}=a;
  const layout=cacheLayout(ctx.scope);
  need(key[0]===layout.key&&entry[0]===layout.entry,"undo payload");
  out.push(print(a,"export type UndoLog<tcx> = snapshot_map.UndoLog<@key<tcx>, @entry<tcx>>;"));
  const error=next("#[derive(Clone,TypeVisitable)]pub struct @error<'tcx>{pub err:ty::error::TypeError<'tcx>,}");
  out.push(print(error,"export interface @error<tcx> { err: ty.TypeError<tcx> }"));
  next("#[derive(Clone)]pub struct Normalized<'tcx,T>{pub value:T,pub obligations:PredicateObligations<'tcx>,}");
  out.push("export interface Normalized<tcx,T> { value: T; obligations: ty.PredicateObligations<tcx> }");
  next("pub type NormalizedTerm<'tcx>=Normalized<'tcx,ty::Term<'tcx>>;");
  out.push("export type NormalizedTerm<tcx> = Normalized<tcx, ty.Term<tcx>>;");
  const adjust=next(`impl<'tcx,T> Normalized<'tcx,T>{
    pub fn @with<U>(self,value:U)->Normalized<'tcx,U>{Normalized{value,obligations:self.obligations}}
  }`);
  out.push(print(adjust,`export const Normalized = {
    @with<tcx,T,U>(self: Normalized<tcx,T>, value: U): Normalized<tcx,U> {
        return { value, obligations: self.obligations }
    },
}`));
  const storage="SnapshotMapStorage<@key<'tcx>,@entry<'tcx>>";
  const cache=next(`pub struct @cache<'a,'tcx>{map:&'a mut ${storage},undo_log:&'a mut InferCtxtUndoLogs<'tcx>,}`,a);
  out.push("",print(cache,`export interface @cache<tcx> {
    map: snapshot_map.SnapshotMapStorage<@key<tcx>, @entry<tcx>>;
    undo_log: InferCtxtUndoLogs<tcx>;
}`));
  const store=next(`#[derive(Clone,Default)]pub struct @store<'tcx>{map:${storage},}`,cache);
  out.push(print(store,`export class @store<tcx> {
    map = storage<@key<tcx>, @entry<tcx>>(snapshot_map.SnapshotMap);
}`));
  next(`#[derive(Copy,Clone,Debug,Hash,PartialEq,Eq)]pub struct @key<'tcx>{
    term:ty::AliasTerm<'tcx>,param_env:ty::ParamEnv<'tcx>,}`,a);
  out.push(print(a,"export type @key<tcx> = InternedKey<ty.AliasTerm<tcx>, ty.ParamEnv<tcx>>;"));
  const create=next(`impl<'tcx>@key<'tcx>{
    pub fn @new(term:ty::AliasTerm<'tcx>,param_env:ty::ParamEnv<'tcx>)->Self{Self{term,param_env}}
  }`,a);
  out.push(print(create,`export const @key = {
    @new<tcx>(term: ty.AliasTerm<tcx>, param_env: ty.ParamEnv<tcx>) {
        return new InternedKey(term, param_env)
    }
}`));
  const rows=next(`#[derive(Clone,Debug)]pub enum @entry<'tcx> @@variants`,a);
  const body=parts(inside(rows.variants),true);
  const names=body.map(row=>{
    const id=typeName(row[0]);
    if(row.length>1)read(row,"NormalizedTerm{ty:NormalizedTerm<'tcx>,complete:Option<EvaluationResult>,}");
    return id;
  });
  distinct(names);
  need(names.join(",")===layout.modes.join(","),"cache input variants");
  const tags=names.map((n,i)=>n+": "+(body[i].length===1?"unit("+i+")":i));
  out.push(print(a,`export const @entry = { ${tags.join(", ")} } as const;
export type @entry<tcx> = Unit<${layout.units.join("|")}> |
    Loaded<${layout.payload}, NormalizedTerm<tcx>, Option<EvaluationResult>>;`));
  const borrowed=next(`impl<'tcx>@store<'tcx>{
    #[inline] pub(crate) fn @with<'a>(&'a mut self,undo_log:&'a mut InferCtxtUndoLogs<'tcx>,)->@cache<'a,'tcx>{
      @cache{map:&mut self.map,undo_log}
    }
  }`,store);
  out.push("",print(borrowed,`export function @with<tcx>(self: @store<tcx>, undo_log: InferCtxtUndoLogs<tcx>): @cache<tcx> {
    return { map: self.map, undo_log }
}`));
  const block=next("impl<'tcx>@cache<'_,'tcx> @@block",store);
  out.push(renderMethods(block,names));
  const reverse=next(`impl<'tcx>Rollback<UndoLog<'tcx>> for @store<'tcx>{
    fn reverse(&mut self,@undo:UndoLog<'tcx>){self.map.reverse(@undo);}
  }`,store);
  out.push(print(reverse,`export function reverse<tcx>(self: @store<tcx>, @undo: UndoLog<tcx>) {
    snapshot_map.implFx(self.map.map).reverse(row(@undo))
}`));
  need(!items.length,"unexpected cache item");
  return [...out,...footer].join("\n").trimEnd()+"\n";
}

function renderMethods(env:Captures,variants:string[]){
  const methods=[...members(env.block,0)];
  const out:string[]=[];
  function method(pattern:string){const m=methods.shift();need(m,pattern);return read(m.row,pattern,env);}
  method(`#[inline]fn map(&mut self,)->SnapshotMapRef<'_,@key<'tcx>,@entry<'tcx>,InferCtxtUndoLogs<'tcx>,>{
    self.map.with_log(self.undo_log)
  }`);
  out.push(`map() {
    return snapshot_map.implMap(snapshot_map.impl(self.map).with_log(withFrom(self.undo_log, impl_from<tcx>().ProjectionCache)))
}`);
  const clear=method("pub fn @clear(&mut self){self.map().clear();}");
  out.push(print(clear,"@clear() { this.map().clear() }"));
  const start=method(`pub fn @start(&mut self,@k:@key<'tcx>,)->Result<(),@entry<'tcx>>{
    let mut @map=self.map();
    if let Some(@e)=@map.get(&@k){return Err(@e.clone());}
    @map.insert(@k,@entry::@initial);
    Ok(())
  }`);
  distinct([start.k[0],start.map[0],start.e[0]]);
  need(variants.includes(start.initial[0])&&start.initial[0]!=="NormalizedTerm","start state");
  out.push(print(start,`@start(@k: @key<tcx>): Result<null, @entry<tcx>> {
    let @map = this.map();
    let @e = @map.get(@k);
    if (@e !== None) return Err(@e.value.clone());
    @map.insert(@k, @entry.@initial)
    return Ok(null)
}`));
  const insert=method(`pub fn @insert(&mut self,@k:@key<'tcx>,@v:NormalizedTerm<'tcx>){
    debug!(@@add,@k,@v);
    let mut @map=self.map();
    if let Some(@entry::@stop)=@map.get(&@k){debug!(@@skip);return;}
    let @fresh=@map.insert(@k,@entry::NormalizedTerm{ty:@v,complete:None});
    assert!(!@fresh,@@message);
  }`);
  distinct([insert.k[0],insert.v[0],insert.fresh[0],insert.map[0]]);
  need(variants.includes(insert.stop[0])&&insert.stop[0]!=="NormalizedTerm","locked state");
  function assertion(a:Captures){
    const message=literal(a,"message");
    need(message.includes("{"+a.k[0]+":?}"),"key assertion");
    return `assert(!@fresh, ${message}, @k, null)`;
  }
  out.push(print(insert,`@insert(@k: @key<tcx>, @v: NormalizedTerm<tcx>) {
    debug(${literal(insert,"add")})?.(@k, @v);
    let @map = this.map();
    if (@map.get(@k)?.value.tag === @entry.@stop.tag) {
        debug(${literal(insert,"skip")})?.();
        return;
    }
    let @fresh = @map.insert(@k, new Loaded(@entry.NormalizedTerm, @v, None));
    ${assertion(insert)}
}`));
  const done=method(`pub fn @complete(&mut self,@k:@key<'tcx>,@r:EvaluationResult){
    let mut @map=self.map();
    match @map.get(&@k){
      Some(@entry::NormalizedTerm{ty,complete:_})=>{
        info!(@@done,@k,ty);
        let mut ty=ty.clone();
        if @r.must_apply_considering_regions(){ty.obligations=PredicateObligations::new();}
        @map.insert(@k,@entry::NormalizedTerm{ty,complete:Some(@r)},);
      }
      ref @value=>{info!(@@skip,@k,@value);}
    };
  }`);
  distinct([done.k[0],done.r[0],done.map[0],done.value[0],"ty"]);
  out.push(print(done,`@complete(@k: @key<tcx>, @r: EvaluationResult) {
    let @map = this.map();
    let @value = @map.get(@k)?.value
    if (@value?.tag === @entry.NormalizedTerm) {
        info(${literal(done,"done")})?.(@k, @value.ty);
        let ty = clone(@value.ty);
        if (EvaluationResultImpl.must_apply_considering_regions(@r)) {
            ty.obligations = PredicateObligations.new()
        }
        @map.insert(@k, new Loaded(@entry.NormalizedTerm, ty, Some(@r)))
    } else {
        info(${literal(done,"skip")})?.(@k, @value ?? None)
    }
}`));
  const check=method(`pub fn @check(&mut self,@k:@key<'tcx>)->Option<EvaluationResult>{
    self.map().get(&@k).and_then(|@res|match @res{
      @entry::NormalizedTerm{ty:_,complete}=>*complete,_=>None,
    })
  }`);
  out.push(print(check,`@check(@k: @key<tcx>): Option<EvaluationResult> {
    let @res = this.map().get(@k)?.value;
    return @res?.tag === @entry.NormalizedTerm ? @res.complete : None
}`));
  const names=[clear.clear,start.start,insert.insert,done.complete,check.check].map(x=>memberName(x[0]));
  while(methods.length){
    const step=method(`pub fn @step(&mut self,@k:@key<'tcx>){
      let @fresh=self.map().insert(@k,@entry::@state);
      assert!(!@fresh,@@message);
    }`);
    need(variants.includes(step.state[0])&&step.state[0]!=="NormalizedTerm","terminal state");
    names.push(memberName(step.step[0]));
    out.push(print(step,`@step(@k: @key<tcx>) {
    let @fresh = this.map().insert(@k, @entry.@state);
    ${assertion(step)}
}`));
  }
  distinct(["map",...names]);
  return print(env,"export function impl<tcx>(self: @cache<tcx>) {")+"\n    return {\n"+indent(indent(out.join(",\n")))+"\n    }\n}";
}

// Two optional index tables defer work for an owner. Removing the first
// key is not enough to claim it, since several keys may share an owner.
import {bind,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {growableStorage} from "./indexed-schema";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {entries,inputMethod,same} from "./query-contract";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

function directions(ctx:RecordIndex,a:Captures){
  const {scope}=ctx,b=binding(scope,a.mode[0],"enum"),owner=b.owner;
  const d=owner.source().items.get(b.name)!,variants=entries(b);
  need(variants.has(a.first[0])&&variants.has(a.fallback[0])&&
    [...variants.values()].every(v=>!v.fields&&!v.tuple)&&!d.row.includes("="),"unit directions");
  const ts="export enum "+typeName(b.name)+" { "+[...variants.keys()].map(typeName).join(", ")+" }\n";
  checkSimilarity(owner.id+"::"+b.name,d.row.join(" "),ts);
  ctx.provide(owner,b.name,ts);
  return ctx.relative(owner,b.name);
}

function inputs(ctx:RecordIndex,d:Directives,a:Captures){
  const {scope}=ctx;
  const names=new Set(["IndexVec","IntervalSet","SparseIntervalMatrix",...[
    a.id,a.arg,a.key,a.ty,a.cx,a.point,a.mode,a.params,a.state,a.job,a.env
  ].map(([name])=>typeName(name))]);
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"deferred import");
    same(scope,u.path.join("::"),binding(scope,u.local));
  }
  need(!names.size&&!d.modules.length&&scope.primitive("bool")&&
    ["Option","Some","Vec","Default","debug_assert"].every(k=>scope.prelude(k))&&!scope.macro(["debug_assert"]),"deferred prelude");
  const vec=binding(scope,"IndexVec","struct"),idx=binding(vec.owner,"Idx","trait"),mode=binding(scope,a.mode[0],"enum");
  need(growableStorage(vec,idx).has("usize"),"index vector backing");
  signature(vec.owner,"impl<I:Idx,T>IndexVec<I,Option<T>>{");
  signature(vec.owner,"pub fn insert(&mut self,index:I,value:T)->Option<T>{self.ensure_contains_elem(index,||None).replace(value)}");
  signature(vec.owner,"pub fn remove(&mut self,index:I)->Option<T>{self.get_mut(index)?.take()}");
  const params=binding(scope,a.params[0],"type"),key=binding(scope,a.key[0],"struct"),id=binding(scope,a.id[0],"struct");
  need(key.indexType&&id.indexType&&binding(scope,a.point[0],"struct").indexType,"integer keys");
  same(params.owner,vec.name,vec);same(params.owner,mode.name,mode);same(params.owner,key.name,key);
  signature(params.owner,print(a,"type @params=IndexVec<@key,Option<@mode>>;"));
  signature(key.owner,print(a,`#[debug_format="'?{}"]#[gate_rustc_only]#[stable_hash]pub struct @key{}`));
  signature(id.owner,print(a,`#[debug_format="_{}"]pub struct @id{const RETURN_PLACE=0;}`));
  const set=binding(scope,"IntervalSet","struct"),matrix=binding(scope,"SparseIntervalMatrix","struct");
  same(set.owner,idx.name,idx);same(matrix.owner,set.name,set);
  inputMethod(ctx,set.owner,"impl<I:Idx>IntervalSet<I>","fn contains(&self,@p:I)->bool");
  inputMethod(ctx,matrix.owner,"impl<R:Idx,C:Step+Idx>SparseIntervalMatrix<R,C>","fn row(&self,@r:R)->Option<&IntervalSet<C>>");
  const cx=binding(scope,a.cx[0],"struct"),ty=binding(scope,a.ty[0],"struct"),visit=ty.owner.child("visit");
  need(visit,"type visitor");
  same(visit,cx.name,cx);
  inputMethod(ctx,visit,print(a,"impl<'tcx>@cx<'tcx>"),print(a,`fn @each(self,value:&impl TypeVisitable<@cx<'tcx>>,
    mut callback:impl FnMut(ty::Region<'tcx>),)`));
  const region=binding(ty.owner,"Region","type"),underlying=region.owner.find(["IrRegion"]);
  need(underlying?.kind==="struct"&&underlying.owner.local,"region interface");
  signature(region.owner,print(a,"pub type Region<'tcx>=IrRegion<@cx<'tcx>>;"));
  for(const [name] of [a.bound,a.erased])inputMethod(ctx,underlying.owner,
    "impl<I:Interner>"+underlying.name+"<I>","fn "+name+"(self)->bool");
  const universe=binding(scope,a.env[0],"struct"),h=print(a,"impl<'tcx>@env<'tcx>");
  same(universe.owner,key.name,key);same(universe.owner,"ty::Region",region);
  inputMethod(ctx,universe.owner,h,print(a,"fn @check(&self,r:@key)->bool"));
  inputMethod(ctx,universe.owner,h,print(a,"fn @convert(&self,r:ty::Region<'tcx>)->@key"));
  const job=binding(scope,a.job[0],"struct");
  for(const b of [id,universe,params,binding(scope,a.state[0],"struct"),binding(scope,a.arg[0],"struct")])same(job.owner,b.name,b);
  inputMethod(ctx,job.owner,print(a,"impl<'a,'tcx>@job<'a,'tcx>"),print(a,`
    fn @run<'drop_data>(&mut self,local:@id,universal_regions:&@env<'tcx>,
      live_region_variances:Option<&mut @params>,liveness_constraints:&mut @state,
      get_drop_args:impl FnOnce()->&'drop_data [@arg<'tcx>],)where 'tcx:'drop_data,`));
  const path=directions(ctx,a);
  ctx.provide(scope,"imports",`import { OptionalRows, type Index } from "@rc2ts/collections";
export { type Vec, FnOnce } from "@rc2ts/collections";
export { Some, None, type Option, type bool, debug_assert } from "@rc2ts/compat";
import { ${mode.name} } from ${JSON.stringify(path)};
`+print(a,`export { @mode };
export type @key = Index<"@key">;
export type @point = Index<"@point">;
export type @id = Index<"@id">;
export type IndexVec<I extends number,T> = OptionalRows<I,NonNullable<T>>;
export const IndexVec = OptionalRows;
export type @params = IndexVec<@key,@mode|null>;
export interface IntervalSet<T> { contains(point: T): boolean }
export interface SparseIntervalMatrix<I,T> { row(i: I): IntervalSet<T> | null }
declare const tag: unique symbol;
export interface @arg<@life> { readonly [tag]: ["@arg", @life] }
export interface @ty<@life> { readonly [tag]: ["@ty", @life] }
export interface @state { readonly [tag]: "@state" }
export interface Region<@life> { @bound(): boolean; @erased(): boolean }
export interface @env<@life> {
    @check(r: @key): boolean;
    @convert(r: Region<@life>): @key;
}
export interface @cx<@life> {
    @each(t: @ty<@life>, callback: (r: Region<@life>) => void): void;
}
export interface @job<@life> {
    @run(local: @id, u: @env<@life>, v: @params | null, l: @state, read: () => readonly @arg<@life>[]): void;
}
`));
}

// Derive debug formatting only for checked index formats. Keep the
// diagnostic lazy and escape all user text before inserting TS code.
function diagnostic(a:Captures){
  const src=stringToken(a.msg[0]);need(src!==undefined,"debug literal");
  const names=new Map([
    [a.vid[0],`"'?" + String(${typeName(a.vid[0])})`],
    [a.old[0],`"Some(_" + String(${typeName(a.old[0])}) + ")"`],
    [a.local[0],`"_" + String(${typeName(a.local[0])})`],
  ]);
  const terms:string[]=[];
  for(const part of src.split(/(\{[^{}]+:\?\})/gu)){
    if(!part)continue;
    if(!/[{}]/.test(part))terms.push(JSON.stringify(part));
    else{
      const code=names.get(part.slice(1,-3));
      need(code&&part.endsWith(":?}"),"unrecognized debug parameter");
      terms.push(code);
    }
  }
  return terms.join(" + ")||'""';
}

export function deferredIndex(tokens:Row,get:()=>RecordIndex){
  if(!["SparseIntervalMatrix","IntervalSet","flatten","is_some_and","to_vec","remove"].every(t=>tokens.includes(t)))return;
  const clean:Row=[],groups=new Map<string,string[]>(),d:Directives={uses:[],modules:[]};
  let pending:Row=[];
  for(const t of tokens){
    if(t.startsWith("//")){pending.push(t);continue;}
    if(pending.length){
      const notes=groups.get(t)??[];
      notes.push(pending.join("\n"));groups.set(t,notes);pending=[];
    }
    clean.push(t);
  }
  let pos=0;
  while(clean[pos]==="use"){
    const end=readDirective(clean,pos,d);
    need(end>pos,"deferred import");pos=end;
  }
  const query=bind(clean.slice(pos),`
    pub(super) trait @source{fn @forKey(&mut self,@region:@key)->@view<'_>;}
    pub(super) struct @view<'@borrow>{
      pub(super) @dir:@mode,@points:Option<&'@borrow IntervalSet<@point>>,
    }
    impl<'@borrow>@view<'@borrow>{
      #[inline] pub(super) fn @ctor<'@life>(
        @region:@key,@vars:&@params,@universe:&@env<'@life>,@points:&'@borrow SparseIntervalMatrix<@key,@point>,
      )->Self{
        let @test=@universe.@check(@region);
        let @dir=if @test{@mode::@first}else{
          @vars.get(@region).copied().flatten().unwrap_or(@mode::@fallback)
        };
        let @points=@points.row(@region);
        Self{@dir,@points}
      }
      pub(super) fn @contains(&self,@at:@point)->bool{
        self.@points.is_some_and(|@set|@set.contains(@at))
      }
    }
    #[derive(Default)]
    pub(crate) struct @table<'@life>{
      @byKey:IndexVec<@key,Option<@id>>,
      @byId:IndexVec<@id,Option<Vec<@arg<'@life>>>>,
    }
    impl<'@life>@table<'@life> @@body`);
  if(!query)return;
  const a=read(query.body,`{
    pub(crate) fn @defer(&mut self,@ctx:@cx<'@life>,@universe:&@env<'@life>,@local:@id,@localTy:@ty<'@life>,@args:&[@arg<'@life>],){
      self.@byId.insert(@local,@args.to_vec());
      @ctx.@each(&@localTy,|@region|{
        if @region.@bound()||@region.@erased(){return;}
        let @vid=@universe.@convert(@region);
        let @old=self.@byKey.insert(@vid,@local);
        debug_assert!(@old.is_none(),@@msg,);
      });
    }
    #[inline] pub(crate) fn @ensure(
      &mut self,@region:@key,@universe:&@env<'@life>,@live:&mut @state,@vars:&mut @params,@comp:&mut @job<'_,'@life>,
    ){
      let Some(@local)=self.@byKey.remove(@region)else{return;};
      let Some(@values)=self.@byId.remove(@local)else{return;};
      @comp.@run(@local,@universe,Some(@vars),@live,||{&@values});
    }
  }`,query);
  const ctx=get(),message=diagnostic(a);
  inputs(ctx,d,a);
  a.storage=[typeName(a.view[0])+"Data"];
  a.matrix=[typeName(a.points[0])+"_"];
  const note=(name:string,n=0)=>{
    const text=groups.get(name)?.shift(),pad=" ".repeat(n);
    return text?pad+text.replaceAll("\n","\n"+pad)+"\n":"";
  };
  const render=(strings:TemplateStringsArray,...args:string[])=>strings.map((s,i)=>print(a,s)+(args[i]??"")).join("");
  const ts=render`import { IndexVec, IntervalSet, SparseIntervalMatrix, @id, @arg, @key, @ty, @cx, @point, @mode, @params, @state, @job, @env, Option, Some, None, Vec, bool, debug_assert, FnOnce } from ${JSON.stringify(ctx.relative(ctx.scope,"imports"))};

${note("pub")}export interface @source {
    @forKey(@region: @key): @view;
}

${note("pub")}interface @storage {
    @dir: @mode,
    @points: Option<IntervalSet<@point>>,
}

export class @view {
    constructor(readonly self: @storage) {}
    get @dir() { return this.self.@dir; }
    static @ctor<@life>(
        @region: @key,
        @vars: @params,
        @universe: @env<@life>,
        @matrix: SparseIntervalMatrix<@key, @point>,
    ) {
${note("let",8)}        let @test = @universe.@check(@region);

${note("let",8)}        let @dir = @test ? @mode.@first : @vars
            .get(@region)
            .copied()
            .flatten()
            .unwrap_or(@mode.@fallback);
        let @points = @matrix.row(@region);
        return new @view({ @dir, @points });
    }

    @contains(@at: @point): bool {
        const { self } = this;
        return self.@points?.contains(@at) ?? false;
    }
}

${note("#")}export class @table<@life> {
${note(a.byKey[0],4)}    @byKey: IndexVec<@key, Option<@id>> = IndexVec.default();

${note(a.byId[0],4)}    @byId: IndexVec<@id, Option<Vec<@arg<@life>>>> = IndexVec.default();

    static default<@life>() { return new @table<@life>(); }

${note("pub",4)}    @defer(
        @ctx: @cx<@life>,
        @universe: @env<@life>,
        @local: @id,
        @localTy: @ty<@life>,
        @args: readonly @arg<@life>[],
    ) {
        const self = this;
${note("self",8)}        self.@byId.insert(@local, @args.slice());

${note(a.ctx[0],8)}        @ctx.@each(@localTy, @region => {
${note("if",12)}            if (@region.@bound() || @region.@erased()) {
                return;
            }
            let @vid = @universe.@convert(@region);
${note("let",12)}            let @old = self.@byKey.insert(@vid, @local);
            if (@old !== None) debug_assert(false, ${message});
        });
    }

${note("#",4)}    @ensure(
        @region: @key,
        @universe: @env<@life>,
        @live: @state,
        @vars: @params,
        @comp: @job<@life>,
    ) {
        const self = this;
        let @local = self.@byKey.remove(@region);
        if (@local === None) return;
        let @values = self.@byId.remove(@local);
        if (!Array.isArray(@values)) return;
        @comp.@run(@local, @universe, Some(@vars), @live, FnOnce({ direct: () => {
            return @values;
        } }));
    }
}`;
  return [ts,...[...groups.values()].flat(),...pending].join("\n").trimEnd()+"\n";
}

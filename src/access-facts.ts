// Walk a MIR body using the same visitor, use classifier and location
// converter as the indexed use lists. Only caller-provided data is
// described here; the methods of the collector are emitted below.
import {bind,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {entries,inputMethod,same} from "./query-contract";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import {recordDeclarations,type RecordIndex} from "./record-index";
import {matchRows} from "./record-repetitions";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";
import {visitorMethods} from "./visitor-trait";
import {walkerWithLocations} from "./walk-lists";

function inputs(ctx:RecordIndex,d:Directives,a:Captures,rows:Captures[]){
  const {scope}=ctx;
  const names=new Set([a.mut,a.context,a.visitor,a.bodyType,a.index,a.location,a.placeType,a.cx,
    a.result,a.moves,a.point,a.factsType,a.map,a.module,a.kind,a.env].map(([id])=>typeName(id)));
  names.add("debug");
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"access import "+u.local);
    if(u.local==="debug")need(scope.macro(u.path)?.owner===scope.macro(["debug"])?.owner,"debug origin");
    else same(scope,u.path.join("::"),binding(scope,u.local));
  }
  need(!names.size&&!d.modules.length&&scope.prelude("Some"),"access imports");
  const f=binding(scope,a.factsType[0],"type"),owner=f.owner;
  const alias=read(owner.source().items.get(f.name)!.row,"pub type @factsType=@all<@model>;",a);
  const all=owner.find(alias.all),tokens=all?.owner.packageTokens?.();
  need(all&&tokens&&all.owner.registry?.startsWith("polonius-engine-"),"missing fact definitions");
  const data=recordDeclarations(tokens).items.get(all.name);
  need(data&&data.vis==="pub","fact fields");
  const record=read(data.row.slice(data.start),"struct @all<@t:FactTypes>@@fields",alias);
  const fields=recordFields(record.fields.slice(1,-1));
  function tuple([id]:Row,x:string,y:string){
    const field=fields.get(id);
    need(field?.vis==="pub"&&field.type.join("")==="Vec<("+record.t[0]+"::"+x+","+record.t[0]+"::"+y+")>","tuple "+id);
  }
  tuple(a.originField,"Variable","Origin");tuple(a.pathField,"Path","Point");
  for(const row of rows)tuple(row.target,"Variable","Point");
  const types=owner.source().implementations.map(({row})=>bind(row,`
    impl polonius_engine::FactTypes for @model{
      type Origin=@origin;type Loan=@loan;type Point=@point;type Variable=@index;type Path=@pathId;
    }`,alias)).find(b=>b!==undefined);
  need(types,"fact categories");
  const origin=binding(owner,types.origin[0],"struct"),vid=binding(owner,"RegionVid","struct");
  const path=binding(owner,types.pathId[0],"struct");
  same(owner,a.point[0],binding(scope,a.point[0]));same(owner,a.index[0],binding(scope,a.index[0]));
  need(origin.indexType&&origin.indexMax&&origin.indexMax===vid.indexMax&&path.indexType,"index layout");
  a.origin=types.origin;a.pathId=types.pathId;
  signature(owner,print(a,`impl From<RegionVid> for @origin{
    fn from(value:RegionVid)->Self{Self::from_usize(value.as_usize())}
  }`));

  const mv=binding(scope,a.moves[0],"struct"),s=mv.owner;
  same(s,a.result[0],binding(scope,a.result[0]));same(s,path.name,path);
  signature(s,print(a,"pub @reverse:MovePathLookup<'tcx>,"));
  inputMethod(ctx,s,"impl<'tcx>MovePathLookup<'tcx>",print(a,"fn @find(&self,place:PlaceRef<'tcx>)->@result"));
  const result=binding(s,a.result[0],"enum"),variant=s.source().items.get(result.name)!;
  read(variant.row.slice(variant.start),"enum @result{@exact(@pathId),@parent(Option<@pathId>),}",a);
  const cx=binding(scope,a.cx[0],"struct"),visit=cx.owner.parent?.()?.child("visit"),universe=binding(scope,a.env[0],"struct");
  need(visit,"visitor inputs");same(visit,cx.name,cx);same(universe.owner,vid.name,vid);
  inputMethod(ctx,visit,print(a,"impl<'tcx>@cx<'tcx>"),print(a,`fn @each(self,value:&impl TypeVisitable<@cx<'tcx>>,
    mut callback:impl FnMut(ty::Region<'tcx>),)`));
  inputMethod(ctx,universe.owner,print(a,"impl<'tcx>@env<'tcx>"),print(a,"fn @intoVid(&self,r:ty::Region<'tcx>)->RegionVid"));
  const trait=binding(scope,a.visitor[0],"trait"),mut=binding(scope,a.mut[0],"enum");
  same(trait.owner,a.placeType[0],binding(scope,a.placeType[0]));
  const contexts=entries(binding(scope,a.context[0],"enum"));
  need(contexts.get(a.write[0])?.tuple?.[0].join("")===mut.name&&entries(mut).has(a.borrow[0])&&
    contexts.get(a.read[0])?.tuple?.length===1&&a.read[0]!==a.write[0],"context cases");
  const deps=walkerWithLocations(ctx,Object.fromEntries(
    ["context","kind","map","classify","point","location","convert","module","visitor","bodyType","entry","local","index","declarations"]
      .map(k=>[k,a[k][0]])));
  const {spec,visitor,dep,points,adapter}=deps;
  same(scope,a.module[0]+"::"+a.kind[0],binding(scope,a.kind[0]));
  const q=(s:string)=>JSON.stringify(s);
  const categories=rows.map(b=>print(b,"    @target: [@index,@point][];")).join("\n");
  const emitted=print(a,`import type { @context } from ${q(visitor)};
${adapter.line}
import { @classify, @kind } from ${q(ctx.relative(dep))};
export { @kind };
import type { PlaceRef, @index, Ty, Region } from ${q(spec)};
export type { @bodyType, @index, @placeType, @location } from ${q(spec)};
export { @visitor, type @context, as_ref } from ${q(visitor)};
export { @mut } from "enum:${mut.owner.id}::@context";
import { @map, @point } from ${q(ctx.relative(points))};
export { @map, @point };
`);
  ctx.provide(scope,"imports",emitted+`export { debug } from "@rc2ts/linked";
import { type Index, newtype_index } from "@rc2ts/collections";
`+print(a,`export type RegionVid = Index<"RegionVid">;
export type @origin = Index<"@origin">;
export const @origin = newtype_index<@origin>(${origin.indexMax});
export type @pathId = Index<"@pathId">;
export type @result = { tag: "@exact"; data: @pathId } | { tag: "@parent"; data: @pathId | null };
export interface @factsType {
${categories}
    @originField: [@index,@origin][];
    @pathField: [@pathId,@point][];
}
export interface @moves<@life> { @reverse: { @find(place: PlaceRef<@life>): @result } }
export interface @cx<@life> { @each(t: Ty<@life>, f: (r: Region<@life>) => void): void }
export interface @env<@life> { @intoVid(r: Region<@life>): RegionVid }
`)+adapter.object+"\n");
}

export function accessFacts(tokens:Row,get:()=>RecordIndex){
  if(!["Visitor","Some","push","iter_enumerated","debug","as_ref","into"].every(t=>tokens.includes(t)))return;
  const clean:Row=[],d:Directives={uses:[],modules:[]},groups=new Map<string,string[]>();
  let pending:Row=[];
  for(const t of tokens){
    if(t.startsWith("//")){pending.push(t);continue;}
    if(pending.length){
      const notes=groups.get(t)??[];
      notes.push(...pending);groups.set(t,notes);pending=[];
    }
    clean.push(t);
  }
  let pos=0;
  while(clean[pos]==="use"){
    const end=readDirective(clean,pos,d);
    need(end>pos,"access import");pos=end;
  }
  const a=bind(clean.slice(pos),`
    pub(crate) fn @emit<'@life>(
      @tcx:@cx<'@life>,@facts:&mut @factsType,@body:&@bodyType<'@life>,@table:&@map,
      @data:&@moves<'@life>,@universe:&@env<'@life>,
    ){
      let mut @visitorVar=@collector{@facts,@data,@table};
      @visitorVar.@entry(@body);
      for (@k,@decl) in @body.@declarations.iter_enumerated(){
        debug!(@@log,@k,@decl.ty);
        @tcx.@each(&@decl.ty,|@region|{
          let @vid=@universe.@intoVid(@region);
          @facts.@originField.push((@k,@vid.into()));
        });
      }
    }
    struct @collector<'@borrowLife,'@life>{
      @facts:&'@borrowLife mut @factsType,@data:&'@borrowLife @moves<'@life>,@table:&'@borrowLife @map,
    }
    impl<'@life>@collector<'_,'@life>{
      fn @get(&self,@pos:@location)->@point{self.@table.@convert(@pos)}
    }
    impl<'@borrowLife,'@life>@visitor<'@life> for @collector<'@borrowLife,'@life>{
      fn @local(&mut self,@k:@index,@c:@context,@pos:@location){
        match @module::@classify(@c) @@cases
      }
      fn @visit(&mut self,@place:&@placeType<'@life>,@c:@context,@pos:@location){
        self.@forward(@place,@c,@pos);
        match @c{
          @context::@read(_)|@context::@write(@mut::@borrow)=>{
            let (@result::@exact(@path)|@result::@parent(Some(@path)))=
              self.@data.@reverse.@find(@place.as_ref())else{return;};
            debug!(@@message);
            self.@facts.@pathField.push((@path,self.@get(@pos)));
          }
          _=>{}
        }
      }
    }`);
  if(!a)return;
  const ctx=get(),{scope}=ctx,arms=matchRows(["match","category",...a.cases],2);
  need(arms&&arms.length>1,"access alternatives");
  const last=arms.pop()!;
  read(last.pattern,"_");read(last.expr,"()");
  const tags=new Set<string>(),fields=new Set<string>();
  const rows=arms.map(({pattern,expr})=>{
    const p=read(pattern,"Some(@kind::@case)");
    const b=read(expr,"debug!(@@event);self.@facts.@target.push((@k,self.@get(@pos)));",{...a,...p});
    const [tag]=b.case,[target]=b.target;
    need(!tags.has(tag)&&!fields.has(target)&&(!a.kind||a.kind[0]===b.kind[0]),"duplicate fact");
    tags.add(tag);fields.add(target);a.kind=b.kind;
    need(!/[{}]/.test(stringToken(b.event[0])??"{}"),"unit event");
    verifyEvent(scope,"debug",b.event);
    return b;
  });
  const choices=entries(binding(scope,a.kind[0],"enum"));
  need(tags.size===choices.size&&[...tags].every(k=>choices.has(k)),"fact categories");
  const declared=visitorMethods(binding(scope,a.visitor[0],"trait")).items.get(a.visit[0]);
  need(declared?.body&&declared.params.length===3,"place callback");
  read(declared.params[0].type,"&@placeType<'@life>",a);
  read(declared.body,"self.@forward(@p,@ct,@loc);",{...a,p:[declared.params[0].name],ct:[declared.params[1].name],loc:[declared.params[2].name]});
  function message([token]:Row,holes:Row){
    const value=stringToken(token);
    need(value&&value.match(/\{[^{}]*\}/g)?.join("")===holes.join("")&&
      !/[{}]/.test(value.replaceAll(/\{[^{}]*\}/g,"")),"event payload");
  }
  message(a.log,["{:?}","{:?}"]);
  message(a.message,[print(a,"{@path:?}"),print(a,"{@pos:?}")]);
  verifyEvent(scope,"debug",[...a.log,",",...a.k,",",...a.decl,".","ty"]);
  verifyEvent(scope,"debug",a.message);
  inputs(ctx,d,a,rows);
  function literal([value]:Row){
    const s=stringToken(value);need(s!==undefined,"event literal");return JSON.stringify(s);
  }
  const armsCode=rows.map(b=>print(b,"case @kind.@case: {\n    debug(")+literal(b.event)+print(b,`)?.();
    self.@facts.@target.push([@k, this.@get(@pos)]);
    break;
}`)).join("\n");
  const note=(k:string,pad="")=>{
    const block=groups.get(k)??[];
    groups.delete(k);return block.map(t=>pad+t+"\n").join("");
  };
  a.state=[typeName(a.collector[0])+"Data"];
  const render=(parts:TemplateStringsArray,...values:string[])=>parts.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  const ts=render`import { @mut, @context, @visitor, @bodyType, @index, @location, @placeType, @cx, @result, @moves, debug, @point, @factsType, @map, @module, @kind, @env, as_ref, @origin } from ${JSON.stringify(ctx.relative(scope,"imports"))};

${note("pub")}export function @emit<@life>(
    @tcx: @cx<@life>,
    @facts: @factsType,
    @body: @bodyType<@life>,
    @table: @map,
    @data: @moves<@life>,
    @universe: @env<@life>,
) {
    let @visitorVar = new @collector({ @facts, @data, @table });
    @visitorVar.@entry(@body);

    for (const [@k, @decl] of @body.@declarations.entries()) {
        debug(${literal(a.log)})?.(@k, @decl.ty);
        @tcx.@each(@decl.ty, @region => {
            let @vid = @universe.@intoVid(@region);
            @facts.@originField.push([@k as @index, @origin.from_usize(@vid)]);
        });
    }
}

${note("struct")}interface @state<@life> {
    @facts: @factsType,
    @data: @moves<@life>,
    @table: @map,
}
class @collector<@life> extends @visitor<@life> {
    constructor(private self: @state<@life>) { super(); }
    @get(@pos: @location): @point {
        return this.self.@table.@convert(@pos);
    }

    @local(@k: @index, @c: @context, @pos: @location) {
        const { self } = this;
        switch (@module.@classify(@c)) {
${indent(indent(indent(armsCode)))}
        }
    }

    @visit(@place: @placeType<@life>, @c: @context, @pos: @location) {
        this.@forward(@place, @c, @pos);
        const { self } = this;
        if (@c.tag === "@read" || (@c.tag === "@write" && @c.data === @mut.@borrow)) {
            let result: @result = self.@data.@reverse.@find(as_ref(@place));
            let @path = result.data;
            if (@path === null) {
${note("return","                ")}                return;
            }
            debug(${literal(a.message)})?.(@path, @pos);
            self.@facts.@pathField.push([@path, this.@get(@pos)]);
        }
    }
}`;
  return [ts,...[...groups.values()].flat(),...pending].join("\n").trimEnd()+"\n";
}

// Resolve visitor overrides, their default forwarders and data reached
// through a borrowed context. The traversal itself uses the shared walk.
import {bind,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {inputMethod,same} from "./query-contract";
import {decl,formals} from "./receiver-types";
import {stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";
import {visitorMethods} from "./visitor-trait";
import {WalkBody} from "./walk-body";
import {publishWalkBody} from "./walk-collect";
import {setup} from "./walk-setup";
import {enumChoices} from "./walk-types";

function inputs(ctx:RecordIndex,d:Directives,a:Captures){
  const {scope}=ctx,code=(s:string)=>print(a,s),q=(s:string)=>JSON.stringify(s);
  const names=new Set([a.set,a.context,a.visitor,a.index,a.location,a.placeType,a.statementType,
    a.statementKind,a.termType,a.termKind,a.owner].map(([id])=>typeName(id)));
  names.add("debug");
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"assignment import "+u.local);
    if(u.local==="debug")need(scope.macro(u.path)?.owner===scope.macro(["debug"])?.owner,"debug origin");
    else same(scope,u.path.join("::"),binding(scope,u.local));
  }
  need(!names.size&&!d.modules.length&&scope.prelude("Some"),"assignment imports");
  const set=binding(scope,a.set[0],"type");
  need(set.name==="FxIndexSet","expected indexed set");
  read(set.owner.source().items.get(set.name)!.row,"pub type @set<@value>=indexmap::IndexSet<@value,FxBuildHasher>;",a);
  const owner=binding(scope,a.owner[0],"struct"),s=owner.owner;
  same(s,set.name,set);same(s,a.index[0],binding(scope,a.index[0]));
  function fields(b:RecordBinding){
    const {row}=decl(b);
    return recordFields(row.slice(formals(b).end+1,-1));
  }
  const storage=fields(owner);
  function field(k:Row,pat:string){
    const item=storage.get(k[0]);
    need(item&&scope.accessible(s,item.vis),"inaccessible field "+k[0]);
    Object.assign(a,read(item.type,pat,a));
  }
  field(a.used,"@set<@index>");
  field(a.body,"&'@outer @bodyType<'tcx>");
  field(a.data,"&'@outer @dataType<'tcx>");
  const data=binding(s,a.dataType[0],"struct"),m=data.owner,rows=fields(data);
  function exported(k:Row,pat:string){
    const item=rows.get(k[0]);
    need(item?.vis==="pub","missing move field "+k[0]);
    read(item.type,pat,a);
  }
  exported(a.paths,"IndexVec<MovePathIndex,MovePath<'tcx>>");
  exported(a.moves,"IndexVec<MoveOutIndex,MoveOut>");
  exported(a.map,"LocationMap<SmallVec<[MoveOutIndex;4]>>");
  for(const key of ["MovePathIndex","MoveOutIndex"])need(binding(m,key,"struct").indexType,"move index");
  same(m,a.location[0],binding(scope,a.location[0]));
  same(m,a.placeType[0],binding(scope,a.placeType[0]));
  const path=fields(binding(m,"MovePath","struct")).get(a.place[0]);
  const moved=fields(binding(m,"MoveOut","struct")).get(a.pathField[0]);
  need(path?.vis==="pub"&&moved?.vis==="pub","missing path fields");
  read(path.type,"@placeType<'tcx>",a);read(moved.type,"MovePathIndex");
  signature(m,code(`impl<T>Index<@location>for LocationMap<T>{
    type Output=T;fn index(&self,index:@location)->&Self::Output{&self.data[self.offset(index)]}
  }`));

  const trait=binding(scope,a.visitor[0],"trait"),methods=visitorMethods(trait).items;
  const root=binding(s,a.bodyType[0],"struct").owner,place=root.child("statement");
  need(place,"place methods");same(place,a.placeType[0],binding(scope,a.placeType[0]));
  const local=fields(binding(scope,a.placeType[0],"struct")).get(a.k[0]);
  need(local?.vis==="pub","place index");
  read(local.type,"@index",a);
  inputMethod(ctx,place,code("impl<'tcx>@placeType<'tcx>"),code("fn @asLocal(&self)->Option<@index>"));
  for(const [key,t,next] of [[a.termEvent,a.termType,a.superTerm],[a.statementEvent,a.statementType,a.superStatement]]){
    const method=methods.get(key[0]);
    same(trait.owner,t[0],binding(scope,t[0],"struct"));
    need(method?.body&&method.params.length===2,"forward callback");
    read(method.params[0].type,"&@t<'tcx>",{t});
    read(method.params[1].type,"@location",a);
    read(method.body,"self.@next(@x,@y);",{next,x:[method.params[0].name],y:[method.params[1].name]});
  }
  const call=enumChoices(binding(scope,a.termKind[0],"enum")).get(a.call[0])?.fields?.get(a.destination[0]);
  const assignment=enumChoices(binding(scope,a.statementKind[0],"enum")).get(a.assign[0])?.tuple;
  need(call&&assignment?.length===1,"missing assignment");
  read(call.type,"@placeType<'tcx>",a);read(assignment[0],"Box<(@placeType<'tcx>,Rvalue<'tcx>)>",a);
  for(const [record,kind] of [[a.termType,a.termKind],[a.statementType,a.statementKind]]){
    const desc=binding(scope,record[0],"struct"),slot=fields(desc).get("kind");
    need(slot?.vis==="pub","missing kind");
    read(slot.type,"@kind<'tcx>",{kind});same(desc.owner,kind[0],binding(scope,kind[0]));
  }
  const nameset=Object.fromEntries(["visitor","context","entry","local","bodyType","index","location"].map(k=>[k,a[k][0]]));
  const w=setup({...ctx,scope:s},trait,nameset,scope),walk=new WalkBody(ctx,w);
  walk.visit(a.entry[0]);
  const {spec,visitor,methods:ts}=publishWalkBody(walk);
  for(const k of [a.termEvent,a.statementEvent,a.superTerm,a.superStatement,a.test])
    need(ts.includes(k[0]+"("),"missing callback "+k[0]);
  need(ts.includes("export function predicate(")&&ts.includes(code("return { @test(): bool")),"untranslated predicate");
  ctx.provide(scope,"imports",code(`import type { @index, @bodyType, @location, @placeType } from ${q(spec)};
export type { @index, @location, @placeType, @termType, @termKind, @statementType, @statementKind } from ${q(spec)};
export { @visitor, type @context, predicate } from ${q(visitor)};
`)+`export { debug } from "@rc2ts/linked";
import { FxIndexSet, type Index } from "@rc2ts/collections";
`+code(`export { @set };
export type MoveOutIndex = Index<"MoveOutIndex">;
export type MovePathIndex = Index<"MovePathIndex">;
export interface Context<@life> {
    @body: @bodyType<@life>;
    @used: FxIndexSet<@index>;
    @data: {
        @map: { index(location: @location): readonly MoveOutIndex[] };
        @moves: readonly { @pathField: MovePathIndex }[];
        @paths: readonly { @place: @placeType<@life> & { @asLocal(): @index | null } }[];
    };
}
`));
}

export function assignmentVisitor(tokens:Row,get:()=>RecordIndex){
  if(!["Visitor","Some","swap_remove","union","debug","cloned","collect"].every(t=>tokens.includes(t)))return;
  const d:Directives={uses:[],modules:[]},clean:Row=[],groups=new Map<string,string[]>();
  let pending:Row=[];
  for(const t of tokens){
    if(t.startsWith("//")){pending.push(t);continue;}
    if(pending.length){
      groups.set(t,[...(groups.get(t)??[]),...pending]);
      pending=[];
    }
    clean.push(t);
  }
  let pos=0;
  while(clean[pos]==="use"){
    const end=readDirective(clean,pos,d);
    need(end>pos,"assignment import");pos=end;
  }
  const a=bind(clean.slice(pos),`
impl<'@life> @owner<'_, '_, '@life> {
    pub(crate) fn @routine(
        &mut self,
        @temps: @set<@index>,
        mut @remain: @set<@index>,
    ) {
        {
            let mut @runner = @collector {
                @temps,
                @remain: &mut @remain,
                @receiver: self,
            };
            @runner.@entry(@runner.@receiver.@body);
        }

        debug!(@@gatherLog, @remain);
        self.@used = self.@used.union(&@remain).cloned().collect();
    }
}

struct @collector<'@borrow, '@outerLife, '@diag, '@life> {
    @temps: @set<@index>,
    @remain: &'@borrow mut @set<@index>,
    @receiver: &'@borrow mut @owner<'@outerLife, '@diag, '@life>,
}

impl @collector<'_, '_, '_, '_> {
    fn @remove(&mut self, @into: @placeType<'_>) {
        self.@remain.swap_remove(&@into.@k);
    }
}

impl<'@life> @visitor<'@life> for @collector<'_, '_, '_, '@life> {
    fn @termEvent(&mut self, @term: &@termType<'@life>, @pos: @location) {
        debug!(@@termLog, @term);
        if let @termKind::@call { @destination, .. } = &@term.kind {
            self.@remove(*@destination);
        }

        self.@superTerm(@term, @pos);
    }

    fn @statementEvent(&mut self, @statement: &@statementType<'@life>, @pos: @location) {
        if let @statementKind::@assign((@into, _)) = &@statement.kind {
            debug!(
                @@statementLog,
                @statement, @into.@k, self.@remain
            );
            self.@remove(*@into);
        }

        self.@superStatement(@statement, @pos);
    }

    fn @local(&mut self, @k: @index, @c: @context, @pos: @location) {
        if @c.@test() && self.@temps.contains(&@k) {
            for @moi in &self.@receiver.@data.@map[@pos] {
                let @mpi = &self.@receiver.@data.@moves[*@moi].@pathField;
                let @path = &self.@receiver.@data.@paths[*@mpi];
                debug!(
                    @@assignmentLog,
                    @path.@place, @k, @path.@place
                );
                if let Some(@user) = @path.@place.@asLocal() {
                    self.@receiver.@used.insert(@user);
                }
            }
        }
    }
}`);
  if(!a)return;
  const ctx=get(),{scope}=ctx;
  inputs(ctx,d,a);
  a.state=[typeName(a.collector[0])+"Data"];
  function literal([t]:Row){
    const value=stringToken(t);need(value!==undefined,"debug literal");
    return JSON.stringify(value);
  }
  function event(token:Row,fields:Row[]){
    const message=stringToken(token[0]);
    need(message!==undefined&&message.split("{:?}").length===fields.length+1&&
      !/[{}]/.test(message.replaceAll("{:?}","")),"debug arguments");
    verifyEvent(scope,"debug",[...token,...fields.flatMap(r=>[",",...r])]);
  }
  event(a.gatherLog,[a.remain]);
  event(a.termLog,[a.term]);
  event(a.statementLog,[a.statement,[...a.into,".",...a.k],["self",".",...a.remain]]);
  const place=[...a.path,".",...a.place];
  event(a.assignmentLog,[place,a.k,place]);
  const note=(k:string,pad="")=>{
    const block=groups.get(k)??[];
    groups.delete(k);return block.map(t=>pad+t+"\n").join("");
  };
  const render=(parts:TemplateStringsArray,...values:string[])=>parts.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  const ts=render`import { @set, @context, @visitor, @index, @location, @placeType, @statementType, @statementKind, @termType, @termKind, debug, Context, predicate } from ${JSON.stringify(ctx.relative(scope,"imports"))};

export class @owner<@life> {
    constructor(private self: Context<@life>) {}
${note("pub","    ")}    @routine(
        @temps: @set<@index>,
        @remain: @set<@index>,
    ) {
        const { self } = this;
        {
            let @runner = new @collector({
                @temps,
                @remain,
                @receiver: self,
            });
            @runner.@entry(@runner.self.@receiver.@body);
        }

${note("debug","        ")}        debug(${literal(a.gatherLog)})?.(@remain);
        self.@used = self.@used.union(@remain).cloned().collect();
    }
}

${note("struct")}interface @state<@life> {
    @temps: @set<@index>,
    @remain: @set<@index>,
    @receiver: Context<@life>,
}

class @collector<@life> extends @visitor<@life> {
    constructor(readonly self: @state<@life>) { super(); }
    @remove(@into: @placeType<@life>) {
${note("self","        ")}        this.self.@remain.swap_remove(@into.@k);
    }

    @termEvent(@term: @termType<@life>, @pos: @location) {
        debug(${literal(a.termLog)})?.(@term);
        if (@term.kind.tag === "@call") {
            const { @destination } = @term.kind;
            this.@remove(@destination);
        }
        this.@superTerm(@term, @pos);
    }

    @statementEvent(@statement: @statementType<@life>, @pos: @location) {
        const { self } = this;
        if (@statement.kind.kind === "@assign") {
            const { lhs: @into } = @statement.kind.@assign;
            debug(${literal(a.statementLog)})?.(
                @statement, @into.@k, self.@remain
            );
            this.@remove(@into);
        }
        this.@superStatement(@statement, @pos);
    }

    @local(@k: @index, @c: @context, @pos: @location) {
        const { self } = this;
        if (predicate(@c).@test() && self.@temps.contains(@k)) {
${note("for","            ")}            for (const @moi of self.@receiver.@data.@map.index(@pos)) {
                let @mpi = self.@receiver.@data.@moves[@moi >>> 0].@pathField;
                let @path = self.@receiver.@data.@paths[@mpi >>> 0];
                debug(${literal(a.assignmentLog)})?.(
                    @path.@place, @k, @path.@place
                );
                const @user = @path.@place.@asLocal();
                if (@user !== null) {
                    self.@receiver.@used.insert(@user);
                }
            }
        }
    }
}`;
  return [ts,...[...groups.values()].flat(),...pending].join("\n").trimEnd()+"\n";
}

// Forward worklist search over a MIR body, with a local visitor as the
// transfer function. Check borrowed methods before exposing their types.
import {bind,read,print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {find,inputMethod,same} from "./query-contract";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";
import {visitorMethods} from "./visitor-trait";
import {classifiedWalker} from "./walk-lists";

function inputs(ctx:RecordIndex,a:Captures,d:Directives){
  const {scope}=ctx,code=(s:string)=>print(a,s),q=(s:string)=>JSON.stringify(s);
  const names=new Set([a.deque,a.set,a.context,a.visitor,a.mir,a.bodyType,a.index,a.location,a.key,a.cx,a.module,
    a.kind,a.cause,a.env].map(([v])=>typeName(v)));
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"worklist import "+u.local);
    const b=scope.find([u.local]);
    need(b,"unresolved "+u.local);
    same(scope,u.path.join("::"),b);
  }
  need(!names.size&&!d.modules.length&&scope.prelude("Some")&&scope.prelude("Option")&&scope.prelude("None"),"worklist imports");
  need(scope.find(a.deque)?.external==="alloc::collections::vec_deque::VecDeque","FIFO origin");
  const set=binding(scope,a.set[0],"type");
  read(set.owner.source().items.get(set.name)!.row,"pub type @set<@value>=indexmap::IndexSet<@value,FxBuildHasher>;",a);

  const cause=binding(scope,a.cause[0],"enum"),env=binding(scope,a.env[0],"struct"),vid=binding(scope,a.key[0],"struct");
  const variants=cause.owner.source().items.get(cause.name)!;
  read(variants.row.slice(variants.start),"enum @cause{@live(@index,@location),@drop(@index,@location),}",a);
  same(cause.owner,a.index[0],binding(scope,a.index[0]));same(cause.owner,a.location[0],binding(scope,a.location[0]));
  same(env.owner,vid.name,vid);same(env.owner,a.location[0],binding(scope,a.location[0]));
  inputMethod(ctx,env.owner,code("impl<'tcx>@env<'tcx>"),code("fn @contains(&self,r:@key,p:@location)->bool"));
  const cx=binding(scope,a.cx[0],"struct"),visit=cx.owner.parent?.()?.child("visit");
  need(visit,"visitor inputs");same(visit,cx.name,cx);
  inputMethod(ctx,visit,code("impl<'tcx>@cx<'tcx>"),code(`fn @each(self,value:&impl TypeVisitable<@cx<'tcx>>,
    mut callback:impl FnMut(ty::Region<'tcx>),)`));
  const region=find(visit,"ty::Region"),underlying=find(region.owner,"IrRegion");
  signature(region.owner,code("pub type Region<'tcx>=IrRegion<@cx<'tcx>>;"));
  inputMethod(ctx,underlying.owner,"impl<I:Interner>"+underlying.name+"<I>",code("fn @convert(self)->@key"));
  same(underlying.owner,vid.name,vid);

  const root=binding(scope,a.bodyType[0],"struct").owner;
  signature(root,code(`impl<'tcx>Index<BasicBlock>for @bodyType<'tcx>{
    type Output=BasicBlockData<'tcx>;
    #[inline] fn index(&self,index:BasicBlock)->&BasicBlockData<'tcx>{&self.basic_blocks[index]}
  }`));
  signature(root,code("pub struct @location{pub @block:BasicBlock,pub @offset:usize,}"));
  const action=find(scope,code("@mir::@action")),term=find(scope,code("@mir::Terminator"));
  const e=action.owner.source().items.get(action.name)!;
  read(e.row.slice(e.start),"enum @action{Continue,Unreachable,Terminate(UnwindTerminateReason),@cleanup(BasicBlock),}",a);
  same(term.owner,action.name,action);
  inputMethod(ctx,term.owner,"impl<'tcx>Terminator<'tcx>",code("fn @successors(&self)->Successors<'_>"));
  inputMethod(ctx,term.owner,"impl<'tcx>Terminator<'tcx>",code("fn @unwind(&self)->Option<&@action>"));
  const methods=visitorMethods(binding(scope,a.visitor[0],"trait")).items;
  const entry=[...methods.values()].find(m=>m.params.length===1&&m.body&&
    bind(m.params[0].type,"&@bodyType<'tcx>",a)&&bind(m.body,"self.@forward(@arg);",{arg:[m.params[0].name]}));
  need(entry,"visitor root");
  a.entry=[entry.name];
  const deps=classifiedWalker(ctx,Object.fromEntries(
    ["context","kind","classify","location","module","visitor","bodyType","entry","local","index","declarations"]
      .map(k=>[k,a[k][0]])));
  const {spec,visitor,dep,adapter}=deps;
  for(const [method,type] of [[a.statement[0],"Statement"],[a.terminatorEvent[0],"Terminator"]]){
    const m=methods.get(method);
    need(m&&m.params.length===2&&deps.methods.includes(method+"("),"missing visitor event");
    read(m.params[0].type,"&"+type+"<'tcx>");read(m.params[1].type,"@location",a);
  }
  need(deps.data.includes(code("@next(): @location")),"untranslated location step");
  same(scope,a.module[0]+"::"+a.kind[0],binding(scope,a.kind[0]));
  const cases=binding(scope,a.kind[0],"enum"),units=dep.source().items.get(cases.name)!;
  read(units.row.slice(units.start),"enum @kind{@defCase,@liveCase,@dropCase,}",a);
  ctx.provide(scope,"imports",code(`import type { @context } from ${q(visitor)};
${adapter.line}
import { @classify, @kind } from ${q(ctx.relative(dep))};
export { @kind };
import type { @index, @location, Ty, Region, Terminator, Statement, BasicBlock } from ${q(spec)};
export { position, type @index, type @location } from ${q(spec)};
export { @visitor, type @context } from ${q(visitor)};
`)+`export { None, Some, type Option } from "@rc2ts/compat";
import { IndexFilter, Coordinates, VecDeque, type Index } from "@rc2ts/collections";
`+code(`export { VecDeque as @deque };
export class @set extends Coordinates {
    insert(p: @location) { return this.add(p.@block, p.@offset); }
}
export type @key = Index<"@key">;
export type @cause = { @live: [@index,@location] } | { @drop: [@index,@location] };
export interface @cx<@life> { @each(t: Ty<@life>, f: (r: Region<@life> & { @convert(): @key }) => void): void }
export interface @env<@life> { @contains(r: @key, p: @location): boolean }
export namespace @mir {
    export type @action = { tag: "Continue" | "Unreachable" } | { tag: "Terminate"; data: unknown } | { tag: "@cleanup"; data: BasicBlock };
}
export interface @bodyType<@life> {
    @declarations: readonly { ty: Ty<@life> }[];
    basic_blocks: readonly {
        statements: readonly Statement<@life>[];
        terminator: Terminator<@life> & {
            @successors(): IndexFilter<BasicBlock>;
            @unwind(): @mir.@action | null;
        };
    }[];
}
`)+adapter.object+"\n");
}

export function useSearch(tokens:Row,get:()=>RecordIndex){
  if(!["Visitor","Some","pop_front","push_back","insert","filter","map"].every(k=>tokens.includes(k)))return;
  const clean=tokens.filter(t=>!t.startsWith("//")),d:Directives={uses:[],modules:[]};
  let pos=0;
  while(clean[pos]==="use"){
    const end=readDirective(clean,pos,d);
    need(end>pos,"worklist import");pos=end;
  }
  const a=bind(clean.slice(pos),`
pub(crate)fn @search<'@life>(
    @body: &@bodyType<'@life>,
    @regioncx: &@env<'@life>,
    @tcx: @cx<'@life>,
    @vid: @key,
    @start: @location,
) -> Option<@cause> {
    let mut @uf = @finder { @body, @regioncx, @tcx, @vid, @start };

    @uf.@search()
}

struct @finder<'@borrow, '@life> {
    @body: &'@borrow @bodyType<'@life>,
    @regioncx: &'@borrow @env<'@life>,
    @tcx: @cx<'@life>,
    @vid: @key,
    @start: @location,
}

impl<'@borrow, '@life> @finder<'@borrow, '@life> {
    fn @search(&mut self) -> Option<@cause> {
        let mut @queue = @deque::new();
        let mut @visited = @set::default();

        @queue.push_back(self.@start);
        while let Some(@pos) = @queue.pop_front() {
            if !self.@regioncx.@contains(self.@vid, @pos) {
                continue;
            }

            if !@visited.insert(@pos) {
                continue;
            }

            let @blockData = &self.@body[@pos.@block];

            let mut @runner = @collector {
                @body: self.@body,
                @tcx: self.@tcx,
                @vid: self.@vid,
                @slot: None,
            };

            let @test = @pos.@offset < @blockData.statements.len();

            if @test {
                @runner.@statement(&@blockData.statements[@pos.@offset], @pos);
            } else {
                @runner.@terminatorEvent(&@blockData.terminator, @pos);
            }

            match @runner.@slot {
                Some(@result::@defCase) => {}

                Some(@result::@liveResult { @k }) => {
                    return Some(@cause::@live(@k, @pos));
                }

                Some(@result::@dropResult { @k }) => {
                    return Some(@cause::@drop(@k, @pos));
                }

                None => {
                    if @test {
                        @queue.push_back(@pos.@next());
                    } else {
                        @queue.extend(
                            @blockData
                                .terminator
                                .@successors()
                                .filter(|&@bb| {
                                    Some(&@mir::@action::@cleanup(@bb))
                                        != @blockData.terminator.@unwind()
                                })
                                .map(|@bb| @location { @offset: 0, @block: @bb }),
                        );
                    }
                }
            }
        }

        None
    }
}

struct @collector<'@borrow, '@life> {
    @body: &'@borrow @bodyType<'@life>,
    @tcx: @cx<'@life>,
    @vid: @key,
    @slot: Option<@result>,
}

enum @result {
    @defCase,
    @liveResult { @k: @index },
    @dropResult { @k: @index },
}

impl<'@borrow, '@life> @visitor<'@life> for @collector<'@borrow, '@life> {
    fn @local(&mut self, @k: @index, @c: @context, _: @location) {
        let @localTy = self.@body.@declarations[@k].ty;

        let mut @flag = false;
        self.@tcx.@each(&@localTy, |@region| {
            if @region.@convert() == self.@vid {
                @flag = true;
            }
        });

        if @flag {
            self.@slot = match @module::@classify(@c) {
                Some(@kind::@defCase) => Some(@result::@defCase),
                Some(@kind::@liveCase) => Some(@result::@liveResult { @k }),
                Some(@kind::@dropCase) => Some(@result::@dropResult { @k }),
                None => None,
            };
        }
    }
}`);
  if(!a)return;
  const ctx=get(),{scope}=ctx;
  a.state=[typeName(a.collector[0])+"Data"];
  a.data=[typeName(a.finder[0])+"Data"];
  inputs(ctx,a,d);
  const ts=print(a,`import { @deque, @set, @context, @visitor, @mir, @bodyType, @index, @location, @key, @cx, @module, @kind, @cause, @env, None, Some, Option, position } from ${JSON.stringify(ctx.relative(scope,"imports"))};

export function @search<@life>(
    @body: @bodyType<@life>,
    @regioncx: @env<@life>,
    @tcx: @cx<@life>,
    @vid: @key,
    @start: @location,
): Option<@cause> {
    let @uf = new @finder({ @body, @regioncx, @tcx, @vid, @start });
    return @uf.@search();
}

interface @data<@life> {
    @body: @bodyType<@life>,
    @regioncx: @env<@life>,
    @tcx: @cx<@life>,
    @vid: @key,
    @start: @location,
}

class @finder<@life> {
    constructor(private self: @data<@life>) {}
    @search(): Option<@cause> {
        const { self } = this;
        let @queue = new @deque<@location>();
        let @visited = new @set();

        @queue.push_back(self.@start);
        for (;;) {
            let @pos = @queue.pop_front();
            if (@pos === None) break;
            if (!self.@regioncx.@contains(self.@vid, @pos)) {
                continue;
            }
            if (!@visited.insert(@pos)) {
                continue;
            }
            let @blockData = self.@body.basic_blocks[@pos.@block >>> 0];
            let @runner = new @collector({
                @body: self.@body,
                @tcx: self.@tcx,
                @vid: self.@vid,
                @slot: None,
            });
            let @test = @pos.@offset < @blockData.statements.length;
            if (@test) {
                @runner.@statement(@blockData.statements[@pos.@offset >>> 0], @pos);
            } else {
                @runner.@terminatorEvent(@blockData.terminator, @pos);
            }

            const result = @runner.self.@slot;
            switch (result?.tag) {
                case "@defCase": break;
                case "@liveResult": {
                    const { @k } = result;
                    return Some({ @live: [@k, @pos] });
                }
                case "@dropResult": {
                    const { @k } = result;
                    return Some({ @drop: [@k, @pos] });
                }
                default: {
                    if (@test) {
                        @queue.push_back(position(@pos).@next());
                    } else {
                        @queue.extend(
                            @blockData
                                .terminator
                                .@successors()
                                .filter(@bb => {
                                    const action: @mir.@action | null = @blockData.terminator.@unwind();
                                    return action?.tag !== "@cleanup" || action.data !== @bb;
                                })
                                .map(@bb => ({ @offset: 0, @block: @bb })),
                        );
                    }
                }
            }
        }
        return None;
    }
}

interface @state<@life> {
    @body: @bodyType<@life>,
    @tcx: @cx<@life>,
    @vid: @key,
    @slot: Option<@result>,
}

type @result = { tag: "@defCase", @k: null } | { tag: "@liveResult", @k: @index } | { tag: "@dropResult", @k: @index };

class @collector<@life> extends @visitor<@life> {
    constructor(readonly self: @state<@life>) { super(); }
    @local(@k: @index, @c: @context, _: @location) {
        const { self } = this;
        let @localTy = self.@body.@declarations[@k >>> 0].ty;
        let @flag = false;
        self.@tcx.@each(@localTy, @region => {
            if (@region.@convert() === self.@vid) {
                @flag = true;
            }
        });

        if (@flag) {
            switch (@module.@classify(@c)) {
                case @kind.@defCase: self.@slot = Some({ tag: "@defCase", @k: null }); break;
                case @kind.@liveCase: self.@slot = Some({ tag: "@liveResult", @k }); break;
                case @kind.@dropCase: self.@slot = Some({ tag: "@dropResult", @k }); break;
                case None: self.@slot = None; break;
            }
        }
    }
}
`);
  return [...tokens.filter(t=>t.startsWith("//")),ts].join("\n");
}

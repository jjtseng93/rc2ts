// An append-only record store, its typed Index impl and direction-specific
// constructors. The nested self object keeps the Rust field and accessor
// distinct when both use the same spelling.
import {bind,print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {indexedStorage} from "./indexed-schema";
import {verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import {same} from "./query-contract";
import {quotedIndices} from "./quoted-indices";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";

function inputs(ctx:RecordIndex,a:Captures){
  const {scope}=ctx,code=(s:string)=>print(a,s);
  const vec=binding(scope,"IndexVec","struct"),slice=binding(scope,"IndexSlice","struct");
  const idx=binding(vec.owner,"Idx","trait");
  same(scope,"rustc_index::IndexVec",vec);same(scope,"rustc_index::IndexSlice",slice);
  need(indexedStorage(vec,idx).has("usize")&&scope.primitive("bool")&&scope.primitive("usize")&&
    scope.prelude("write")&&!scope.macro(["write"]),"indexed vector inputs");
  signature(vec.owner,"pub fn push(&mut self,d:T)->I{let idx=self.next_index();self.raw.push(d);idx}");
  signature(slice.owner,"pub fn next_index(&self)->I{I::new(self.len())}");
  const g=scope.child(a.module[0]),ts=g&&ctx.load(g);
  need(g&&ts?.includes(code("export class @graph<"))&&ts.includes(code("export class @first "))&&
    ts.includes(code("export class @second "))&&ts.includes(code("export type @left = @graph<@first>"))&&
    ts.includes(code("export type @right = @graph<@second>")),"graph directions");
  same(g,a.store[0],binding(scope,a.store[0],"struct"));
  signature(g,code("pub(crate) fn new(direction:D,set:&@store<'_>,num_region_vars:usize,)->Self{"));
  const node=binding(scope,"RegionVid","struct");
  need(node.indexType&&node.indexMax,"node index");
  signature(node.owner,`#[orderable]#[debug_format="'?{}"]#[gate_rustc_only]#[stable_hash]pub struct RegionVid{}`);
  const span=binding(scope,"Span","struct");
  signature(span.owner.parent?.(),"impl fmt::Debug for Span{");
  const loc=binding(scope,a.position[0],"enum");
  same(scope,"crate::type_check::"+loc.name,loc);
  signature(loc.owner,code("pub enum @position{All(Span),Single(Location),}"));
  same(loc.owner,"Span",span);
  signature(binding(loc.owner,"Location","struct").owner,"impl fmt::Debug for Location{");
  for(const b of [loc,binding(scope,"ConstraintCategory","enum"),binding(scope,"VarianceDiagInfo","enum")])
    need(decl(b).attrs.some(r=>r.includes("Debug")),"debug input "+b.name);
  binding(scope,"TyCtxt","struct");
  verifyEvent(scope,"debug",[...a.event,",",...a.item]);
  const indices=quotedIndices(ctx,["rustc_index","newtype_index"],[a.keyCall,a.extraCall]);
  need(indices.names[0]===a.key[0],"index key");
  const q=JSON.stringify;
  ctx.provide(scope,"imports",`import { type ReportSlice, ReportedRows, debugWrite, type Index } from "@rc2ts/collections";
export { debug } from "@rc2ts/linked";
import { type usize, type fmt } from "@rc2ts/compat";
import { ${indices.names[0]} } from ${q(indices.path)};
export type { usize, fmt, ${indices.names[0]} };

`+code(`interface Debug { debug(): string }
export interface Span extends Debug {}
export interface ConstraintCategory<@lt> extends Debug {}
export interface VarianceDiagInfo<I> extends Debug {}
export interface TyCtxt<@lt> {}
export type RegionVid = Index<"RegionVid">;
export const @position = { All: 0, Single: 1 } as const;
export type @position = { tag: 0; data: Span } | { tag: 1; data: Debug };
export type IndexSlice<I extends number,T> = ReportSlice<T> & Pick<ReportedRows<I,T>, "at" | "iter" | "len" | "iter_enumerated">;
export class IndexVec<I extends @key,T> extends ReportedRows<I,T> {
    constructor() { super(n => @key.from_usize(n) as I); }
}
export function write(out: fmt.Formatter, pattern: string, left: RegionVid, right: RegionVid,
    position: @position, variance: Debug, category: Debug, span: Span): fmt.Result {
    return debugWrite(out, pattern, 6, i => {
        switch (i) {
            case 0: return "'?" + left;
            case 1: return "'?" + right;
            case 2: return (position.tag === @position.All ? "All(" : "Single(") + position.data.debug() + ")";
            case 3: return variance.debug();
            case 4: return category.debug();
            default: return span.debug();
        }
    });
}
`));
  return {indices,g};
}

export function indexStore(tokens:Row,get:()=>RecordIndex){
  if(!["IndexSlice","newtype_index","IndexVec","fmt","Index","write","debug"].every(t=>tokens.includes(t)))return;
  const row:Row=[],comments:Row[]=[];
  let notes:Row=[];
  for(const t of tokens){
    if(t.startsWith("//")){notes.push(t);continue;}
    if(notes.length){comments.push(notes);notes=[];}
    row.push(t);
  }
  if(notes.length)comments.push(notes);
  const a=bind(row,`
    use std::fmt;use std::ops::Index;
    use rustc_index::{IndexSlice,IndexVec};
    use rustc_middle::mir::ConstraintCategory;
    use rustc_middle::ty::{RegionVid,TyCtxt,VarianceDiagInfo};
    use rustc_span::Span;use tracing::debug;use crate::type_check::@position;
    pub(crate) mod @module;
    #[derive(Clone,Debug,Default)]
    pub(crate) struct @store<'@lt>{@rows:IndexVec<@key,@record<'@lt>>,}
    impl<'@lt>@store<'@lt>{
      pub(crate) fn @push(&mut self,@item:@record<'@lt>){
        debug!(@@event,@item);
        if @item.@sup==@item.@sub{return;}
        self.@rows.push(@item);
      }
      pub(crate) fn @normal(&self,@size:usize)->@module::@left{
        @module::@graph::new(@module::@first,self,@size)
      }
      pub(crate) fn @reverse(&self,@size:usize)->@module::@right{
        @module::@graph::new(@module::@second,self,@size)
      }
      pub(crate) fn @slice(&self,)->&IndexSlice<@key,@record<'@lt>>{&self.@rows}
    }
    impl<'@lt>Index<@key>for @store<'@lt>{
      type Output=@record<'@lt>;
      fn index(&self,@id:@key)->&Self::Output{&self.@rows[@id]}
    }
    #[derive(Copy,Clone,PartialEq,Eq)]
    pub struct @record<'@lt>{
      pub @sup:RegionVid,pub @sub:RegionVid,pub @loc:@position,pub @span:Span,
      pub @category:ConstraintCategory<'@lt>,pub @info:VarianceDiagInfo<TyCtxt<'@lt>>,pub @flag:bool,
    }
    impl<'@lt>fmt::Debug for @record<'@lt>{
      fn fmt(&self,@out:&mut fmt::Formatter<'_>)->fmt::Result{
        write!(@out,@@pattern,self.@sup,self.@sub,self.@loc,self.@info,self.@category,self.@span,)
      }
    }
    rustc_index::newtype_index!@@keyCall
    rustc_index::newtype_index!@@extraCall
  `);
  if(!a)return;
  const event=stringToken(a.event[0]),pat=stringToken(a.pattern[0]);
  need(event&&/^[^{}]*\{:\?\}[^{}]*$/.test(event)&&pat&&/^(?:[^{}]*\{:\?\}){6}[^{}]+$/.test(pat),"debug format");
  const ctx=get(),{indices,g}=inputs(ctx,a);
  const note=(pad="")=>comments.length?comments.shift()!.map(line=>pad+line+"\n").join(""):"";
  const q=JSON.stringify;
  const render=(strings:TemplateStringsArray,...values:string[])=>strings.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  const main=render`import { fmt, IndexSlice, IndexVec, @key, ConstraintCategory, RegionVid, TyCtxt, VarianceDiagInfo, Span, debug, @position, usize, write } from ${q(ctx.relative(ctx.scope,"imports"))};
import * as @module from ${q(ctx.relative(g))};
export { @module };

${note()}export class @store<@lt> {
    readonly self = { @rows: new IndexVec<@key, @record<@lt>>() };

    @push(@item: @record<@lt>) {
        debug(${q(event)})?.(@item);
        if (@item.@sup === @item.@sub) {
${note("            ")}            return;
        }
        this.self.@rows.push(@item);
    }

${note("    ")}    @normal(@size: usize): @module.@left {
        return @module.@graph.new(new @module.@first(), this.self, @size);
    }

${note("    ")}    @reverse(@size: usize): @module.@right {
        return @module.@graph.new(new @module.@second(), this.self, @size);
    }

    @slice(): IndexSlice<@key, @record<@lt>> {
        return this.self.@rows;
    }

    index(@id: @key): @record<@lt> {
        return this.self.@rows.at(@id);
    }
}

export interface @record<@lt> {
${note("    ")}    @sup: RegionVid;
${note("    ")}    @sub: RegionVid;
${note("    ")}    @loc: @position;
${note("    ")}    @span: Span;
${note("    ")}    @category: ConstraintCategory<@lt>;
${note("    ")}    @info: VarianceDiagInfo<TyCtxt<@lt>>;
${note("    ")}    @flag: boolean;
}

export class @record<@lt> {
    fmt(@out: fmt.Formatter): fmt.Result {
        const self = this;
        return write(@out, ${q(pat)},
            self.@sup, self.@sub, self.@loc, self.@info, self.@category, self.@span);
    }
}

export { ${indices.names.join(", ")} } from ${q(indices.path)};
`;
  return main+comments.flat().map(line=>line+"\n").join("");
}

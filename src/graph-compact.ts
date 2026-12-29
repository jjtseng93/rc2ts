// A graph cleanup borrowed by more than one MIR pass. Resolve it in the
// helper's own module, including the DFS, index bounds and source sentinel.
import {moduleSpec} from "./collection-graph";
import {collections} from "./collection-types";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {preorderView} from "./preorder-view";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {availableMethods} from "./shared-storage";
import {checkSimilarity} from "./similarity";
import {publicField} from "./visitor-body";
import {requireOp as check} from "./visitor-index-ops";
import type {IndexedPolicy} from "./visitor-policy";
import {indexOrigin} from "./visitor-records";
import {substitute} from "./visitor-walker";

export function indexedMethod(b:RecordBinding,id:string){
  const fn=availableMethods(b,id).get(id)?.fn;
  check(fn?.body&&fn.decl.vis==="pub","public indexed method "+id);
  return ["pub",...fn.decl.row.slice(fn.decl.start)];
}

function cleanup(scope:RecordScope,n:Capture){
  const rows=scope.source().items,entry=rows.get(n.compact);
  check(entry?.vis==="super"&&!entry.attrs.length,"cleanup entry");
  requireShape(entry.row,`pub(super) fn @compact(@arg:&mut @bodyType<'_>){
    @helper(@arg,@traversal::@reachable(@arg));
  }`,n);
  const helper=rows.get(n.helper);
  check(helper&&!helper.vis&&!helper.attrs.length,"reachable cleanup helper");
  requireShape(helper.row,`fn @helper(@body:&mut @bodyType<'_>,@mask:DenseBitSet<@index>){
    debug_assert_eq!(@mask,@traversal::@reachable(@body));
    let @predicate=|@data:&@entry<'_>|{@data.@empty()&& !@data.@cleanup};
    let @duplicates=@body.@field.iter_enumerated()
      .filter(|(@bb,@row)|@predicate(@row)&&@mask.contains(*@bb)).count();
    let @size=@body.@field.len();
    if @size==@mask.count()&&@duplicates<=1{return;}
    let @table=@body.@field.as_mut();
    let mut @replacements:Vec<_>=(0..@size).map(@index::new).collect();
    let mut @orig=0;
    let mut @used=0;
    let mut @kept=None;
    let mut @dedup=false;
    @table.raw.retain(|@item|{
      let @from=@index::new(@orig);
      if !@mask.contains(@from){@orig+=1;return false;}
      let @to=@index::new(@used);
      if @predicate(@item){
        let @kept=*@kept.get_or_insert(@to);
        if @kept!=@to{
          @replacements[@orig]=@kept;
          @dedup=true;
          @orig+=1;
          return false;
        }
      }
      @replacements[@orig]=@to;
      @used+=1;
      @orig+=1;
      true
    });
    if @dedup{
      @table[@kept.unwrap()].@header.@info=
        @sourceType{@span:@dummy,@scope:@origin};
    }
    for @block in @table{
      @block.@header.@remap(|@target| *@target=@replacements[@target.index()]);
    }
  }`,n);
  return entry.row.join(" ")+"\n"+helper.row.join(" ");
}

function validate(scope:RecordScope,p:IndexedPolicy,n:Capture){
  const root=p.root.owner;
  for(const b of [p.index,p.root,p.entry,p.tags.root])
    check(sameBinding(scope.find([b.name]),b),"cleanup type "+b.name);
  const bound=scope.orderedIndex?.([n.index]);
  check(bound&&bound.name===p.index.name&&scope.prelude("Vec")&&scope.prelude("None")&&
    !scope.macro(["debug_assert_eq"])&&scope.find(["DenseBitSet"])?.owner.id==="rustc_index::bit_set","cleanup storage");
  requireShape(publicField(p.entry,n.cleanup).type,"bool",n);
  requireShape(indexedMethod(p.entry,n.empty),`pub fn @empty(&self)->bool{
    self.@items.is_empty()&&matches!(self.@header.@kind,@choices::@stop)
  }`,n);
  const stop=p.entry.owner.variant([n.choices,n.stop]);
  check(stop&&stop.owner===p.tags.root.owner&&stop.name===n.choices,"empty terminator");
  requireShape(indexedMethod(p.storage,"as_mut"),`pub fn as_mut(&mut self)->&mut IndexVec<@index,@entry<'@life>>{
    self.@invalidate();&mut self.@dataField
  }`,n);
  requireShape(indexedMethod(p.storage,n.borrow),`pub fn @borrow(&mut self)->&mut IndexVec<@index,@entry<'@life>>{
    &mut self.@dataField
  }`,n);
  const code=(s:string)=>substitute(s,n);
  // The caller owns the terminator and implements its mutable edge walk.
  // Only the assignment to each visited target becomes a returned index.
  signature(p.header.owner,code(`pub fn @remap<'a>(&'a mut self,f:impl FnMut(&'a mut @index)){
    self.@kind.@remap(f)
  }`));
  requireShape(publicField(p.header,n.info).type,"@sourceType",n);
  const info=binding(scope,n.sourceType,"struct");
  check(info.owner===root&&sameBinding(p.header.owner.find([n.sourceType]),info),"source record");
  requireShape(publicField(info,n.span).type,"@spanType",n);
  requireShape(publicField(info,n.scope).type,"@scopeType",n);
  const origin=indexOrigin(root,n.scopeType),dummy=binding(scope,n.dummy,"const");
  check(origin?.name===n.origin&&sameBinding(scope.find([n.origin]),binding(root,n.origin,"const"))&&
    sameBinding(root.find([n.spanType]),binding(dummy.owner,n.spanType,"struct")),"outermost source scope");
  signature(dummy.owner,code("pub struct @spanType(u64);"));
  signature(dummy.owner,code("pub const @dummy:@spanType=InlineCtxt::try_new_span(0,0,0).unwrap();"));
  signature(dummy.owner,"impl InlineCtxt {const PREFIX_VALUE:u32=0b0;");
  signature(dummy.owner,"Some(Span(Self::PREFIX.set(Self::PREFIX_VALUE)|Self::LEN.set(len)|Self::CTXT.set(ctxt)|Self::LO.set(lo),))");
  return bound.max;
}

export function compactGraph(ctx:RecordIndex,entry:RecordBinding,p:IndexedPolicy,c:Capture){
  const scope=entry.owner;
  const n:Capture={compact:entry.name,index:p.index.name,entry:p.entry.name,bodyType:p.root.name,
    field:c.field,header:c.header,kind:c.kind,items:c.items,choices:c.choices,life:c.life,borrow:c.borrow};
  const source=cleanup(scope,n),max=validate(scope,p,n);
  const walk=scope.find([n.traversal,n.reachable]);
  check(walk?.kind==="fn"&&walk.name===n.reachable&&walk.owner.parent?.()===p.root.owner,"local traversal");
  const dfs=preorderView(ctx,p.root.owner,walk.owner,walk.name);
  check(dfs.a.blocks===n.field&&dfs.a.index===n.index&&dfs.a.header===n.header,"preorder inputs");
  const compat="@rc2ts/compat";
  const code=(chunks:TemplateStringsArray,...paths:string[])=>
    chunks.map((s,i)=>substitute(s,n)+(paths[i]??"")).join("");
  const types=ctx.inputs(scope,code`import type { @index, @choices } from "${ctx.relative(scope,"imports")}";
import type { Iterator, IndexedRows } from "${collections}";
import type * as mir from "${moduleSpec(p.root.owner)}";

export type @entry<$@life> = mir.@entry<$@life> & {
    @header: {
        @kind: @choices<$@life>;
        @info: { @span: bigint; @scope: number };
        ${dfs.a.successors}(): Iterator<@index>;
        @remap(f: (target: @index) => @index): void;
    };
};
export type @bodyType<$@life> = {
    @field: Pick<IndexedRows<@index, @entry<$@life>>, "iter_enumerated" | "at" | "len"> & {
        as_mut(): @entry<$@life>[];
    };
} & mir.@bodyType<$@life>;
`);
  const api=ctx.provide(scope,"imports",code`import { newtype_index } from "${collections}";
import type { @index as Key } from "${moduleSpec(p.root.owner)}";
export { DenseBitSet, Indices as Vec, Usize, equalBits as debug_assert_eq, retainRows as retain } from "${collections}";
export { None } from "${compat}";
export { @choices } from "${p.tagSpec}";
export * as @traversal from "${dfs.spec}";
export type @index = Key;
export const @index = newtype_index<Key>(${max});
export const @dummy = 0n, @origin = 0;
export type { @bodyType, @entry } from "${types}";
`);
  const ts=code`import { @bodyType, @index, @entry, DenseBitSet, @choices, retain, @dummy, @origin, debug_assert_eq, @traversal, None, Vec, Usize } from "${api}";

export function @compact(@arg: @bodyType<unknown>) {
    @helper(@arg, @traversal.@reachable(@arg));
}
export function @helper(@body: @bodyType<unknown>, @mask: DenseBitSet<@index>) {
    debug_assert_eq(@mask, @traversal.@reachable(@body));
    let @predicate = (@data: @entry<unknown>) => {
        return @data.@items.is_empty() && @data.@header.@kind.tag === @choices.@stop && !@data.@cleanup;
    };
    let @duplicates = @body.@field.iter_enumerated()
        .filter(([@bb, @row]) => @predicate(@row) && @mask.contains(@bb)).count();
    let @size = @body.@field.len();
    if (@size === @mask.count() && @duplicates <= 1) {
        return;
    }
    let @table = @body.@field.as_mut();
    let @replacements = Vec.from_fn_n(i => @index.new(i), @size, Usize);
    let @orig = 0;
    let @used = 0;
    let @kept: @index | null = None;
    let @dedup = false;
    retain(@table, @item => {
        let @from = @index.new(@orig);
        if (!@mask.contains(@from)) {
            @orig += 1;
            return false;
        }
        let @to = @index.new(@used);
        if (@predicate(@item)) {
            @kept ??= @to;
            if (@kept !== @to) {
                @replacements.set(@orig, @kept);
                @dedup = true;
                @orig += 1;
                return false;
            }
        }
        @replacements.set(@orig, @to);
        @used += 1;
        @orig += 1;
        return true;
    });
    if (@dedup) {
        @body.@field.at(@kept!).@header.@info =
            { @span: @dummy, @scope: @origin };
    }
    for (let @block of @table) {
        @block.@header.@remap(@target => @replacements.at(@target));
    }
}
`;
  checkSimilarity(scope.id+"::"+n.compact,source,ts);
  return {api,spec:ctx.provide(scope,"dead",ts)};
}

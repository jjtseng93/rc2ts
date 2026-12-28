// Methods on sorted inclusive pairs and typed matrices. Bounds, casts and
// every merge branch remain in the generated provider. Storage only supplies
// vector and iterator primitives.
import {basename} from "node:path";
import {distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {indexScalars} from "./indexed-schema";
import type {Row} from "./item-syntax";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import type {RecordBinding,RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {appendRange,extra} from "./range-queries";
import {matrix,rowStorage} from "./range-matrix";
import {implementationItems} from "./associated-impl-syntax";
import {emitted} from "./word-codec";
import {testProviderTokens} from "./record-index";
import {need} from "./traversal-model";
import {memberName} from "./record-fields";
function substitute(t:string,a:Capture){return t.replace(/@(\w+)/g,(_,k)=>memberName(a[k]));}

function insert(row:Row,a:Capture){
  // Only the first component is reused across an in-place tuple write.
  // Check no preceding writes or aliasing can change its value.
  const msg=row.at(-5)??"";
  need(msg?.startsWith('"')&&msg.endsWith('"'),"range assertion");
  requireShape(row,`pub fn @push_range(&mut self,@range:impl RangeBounds<@I>+Clone)->bool{
    let @start=@lower(@range.clone());
    let Some(@end)=@upper(self.@domain,@range) else{return false;};
    if @start>@end{return false;}
    let @next=self.@map.partition_point(|@r|@r.0<=@end+1);
    let @result=if let Some(@right)=@next.checked_sub(1){
      let (@prev_start,@prev_end)=self.@map[@right];
      if @prev_end+1>=@start {
        if @start<@prev_start{
          let @left=self.@map.partition_point(|@l|@l.1+1<@start);
          let @min=std::cmp::min(self.@map[@left].0,@start);
          let @max=std::cmp::max(@prev_end,@end);
          self.@map[@right]=(@min,@max);
          if @left!=@right{self.@map.drain(@left..@right);}
          true
        }else{
          if @end>@prev_end{self.@map[@right].1=@end; true}else{false}
        }
      }else{
        self.@map.insert(@right+1,(@start,@end));true
      }
    }else{
      if self.@map.is_empty(){self.@map.push((@start,@end));}
      else{self.@map.insert(@next,(@start,@end));}
      true
    };
    debug_assert!(self.@check(),${msg});@result
  }`,a);
  distinct([a.range,a.start,a.end,a.next,a.right,a.left,a.prev_start,a.prev_end,a.result,a.min,a.max,
    "self","checked_sub","cmp","None","debug_assert",a.lower,a.upper]);
  need(a.r!==a.end&&a.l!==a.start&&/^"[^{}]*\{\w+:\?\}[^{}]*\{\w+:\?\}[^{}]*\{self:\?\}"$/.test(msg)&&
    msg.includes("{"+a.start+":?}")&&msg.indexOf("{"+a.end+":?}")>msg.indexOf("{"+a.start+":?}"),"range diagnostic");
  return substitute(`@push_range(@range: RangeBounds<@I>): boolean {
    const self = this
    let @start = @lower(@range.clone())
    let @end = @upper(self.@domain, @range)
    if (@end === None) { return false }
    if (@start > @end) { return false }
    let @next = self.@map.partition_point(@r => @r[0] <= @end + 1)
    let @result
    let @right = checked_sub(@next, 1)
    if (@right !== None) {
        let [@prev_start, @prev_end] = self.@map.at(@right)
        if (@prev_end + 1 >= @start) {
            if (@start < @prev_start) {
                let @left = self.@map.partition_point(@l => @l[1] + 1 < @start)
                let @min = cmp.min(self.@map.at(@left)[0], @start)
                let @max = cmp.max(@prev_end, @end)
                self.@map.set(@right, [@min, @max])
                if (@left != @right) { self.@map.drain(@left, @right) }
                @result = true
            } else {
                if (@end > @prev_end) {
                    self.@map.set(@right, [@prev_start, @end])
                    @result = true
                } else {
                    @result = false
                }
            }
        } else {
            self.@map.insert(@right + 1, [@start, @end])
            @result = true
        }
    } else {
        if (self.@map.is_empty()) { self.@map.push([@start, @end]) }
        else { self.@map.insert(@next, [@start, @end]) }
        @result = true
    }
    debug_assert(self.@check(), ${msg}, @start, @end, self)
    return @result
}`,a);
}

const headers=[...extra,
  ["make","pub fn @make(@domain:usize)->@set<@I>{@set{@map:SmallVec::new(),@domain,@data:PhantomData}}",
    `static @make<@I extends Idx>(@domain: usize): @set<@I> {
    return new @set({ @map: SmallVec.new(), @domain, @data: PhantomData })
}`],
  ["iter","pub fn @iter(&self)->impl Iterator<Item=@I>where @I:Step,{self.@intervals().flatten()}",
    `@iter() {
    let self = this
    return self.@intervals().flatten()
}`],
  ["intervals",`pub fn @intervals(&self)->impl Iterator<Item=RangeInclusive<@I>> where @I:Step,{
      self.@map.iter().map(|&(@lo,@hi)|RangeInclusive{start:@I::new(@lo as usize),last:@I::new(@hi as usize),})
    }`,
    `@intervals() {
    let self = this
    return self.@map.iter().map(([@lo, @hi]) => new RangeInclusive<@I>({
        start: @I.new(@lo as usize),
        last: @I.new(@hi as usize)
    }))
}`],
  ["add","pub fn @add(&mut self,@point:@I)->bool{self.@push_range(@point..=@point)}",
    `@add(@point: @I): boolean {
    let self = this
    return self.@push_range(new RangeInclusive({ start: @point, last: @point }))
}`],
  ["has",`pub fn @has(&self,@needle:@I)->bool{
    let @needle=@needle.index() as u32;
    let Some(@last)=self.@map.partition_point(|@r|@r.0<=@needle).checked_sub(1)else{return false;};
    let (_,@prev)=&self.@map[@last];@needle<=*@prev
  }`,`@has(@needle: @I): boolean {
    let self = this
    let @last = checked_sub(self.@map.partition_point(@r => @r[0] <= @needle), 1)
    if (@last === None) { return false }
    let [_, @prev] = self.@map.at(@last)
    return @needle <= @prev
}`],
  ["last_in",`pub fn @last_in(&self,@range:impl RangeBounds<@I>+Clone)->Option<@I>{
    let @lo=@lower(@range.clone());
    let Some(@hi)=@upper(self.@domain,@range)else{return None;};
    if @lo>@hi{return None;}
    let Some(@last)=self.@map.partition_point(|@r|@r.0<=@hi).checked_sub(1)else{return None;};
    let (_,@prev)=&self.@map[@last];
    if @lo<=*@prev{Some(@I::new(std::cmp::min(*@prev,@hi)as usize))}else{None}
  }`,`@last_in(@range: RangeBounds<@I>): Option<@I> {
    let self = this
    let @lo = @lower(@range.clone())
    let @hi = @upper(self.@domain, @range)
    if (@hi === None) { return None }
    if (@lo > @hi) { return None }
    let @last = checked_sub(self.@map.partition_point(@r => @r[0] <= @hi), 1)
    if (@last === None) { return None }
    let [_, @prev] = self.@map.at(@last)
    return @lo <= @prev ? Some(@I.new(cmp.min(@prev, @hi) as usize)) : None
}`],
  ["check",`fn @check(&self)->bool{
    let mut @current:Option<u32>=None;
    for (@lo,@hi)in &self.@map{
      if @lo>@hi||@current.is_some_and(|@x|@x+1>=*@lo){return false;}
      @current=Some(*@hi);
    }
    @current.is_none_or(|@x|@x<self.@domain as u32)
  }`,`private @check(): boolean {
    let self = this
    let @current: Option<u32> = None
    for (let i = 0; i < self.@map.len(); i++) {
        let [@lo, @hi] = self.@map.at(i)
        if (@lo > @hi || @current !== None && @current + 1 >= @lo) { return false }
        @current = Some(@hi)
    }
    return @current === None || @current < self.@domain
}`]
];

const imports=["I","PhantomData","Bound","RangeBounds","RangeInclusive","SmallVec","Idx","u32","usize","Option","Some","None","debug_assert","checked_sub","cmp"];
const tests=["range","inclusive","assert","assert_eq"];

function fields(a:Capture,spec:string){
  const pair="SmallVec<[u32, u32]>";
  // Keep these aliases in the private helper. Direct class re-exports lose
  // the vector receiver in native AOT. Rust clients still import by name.
  return ['import * as RangeStorage from "@rc2ts/collections/range";',
    ...[...imports,...tests,"IndexVec"].map(k=>k==="Option"?"export type Option<T> = RangeStorage.Option<T>;":
      ["Idx","u32","usize"].includes(k)?"export type "+k+" = RangeStorage."+k+";":
      "export import "+(k==="I"?a.I:k)+" = RangeStorage."+k+";"),
    substitute(`export class Fields<@I> {
    @map: ${pair}
    @domain: usize
    @data: PhantomData<@I>
    constructor(s: { @map: ${pair}, @domain: usize, @data: PhantomData<@I> }) {
        this.@map = s.@map
        this.@domain = @I.new(s.@domain)
        this.@data = s.@data
    }
}
import type { @set } from ${JSON.stringify(spec)};
export class RowFields<@R extends Idx, @C extends Idx> {
    @store: IndexVec<@R, @set<@C>>
    @width: usize
    constructor(s: { @store: IndexVec<@R, @set<@C>>, @width: usize }) {
        this.@store = s.@store
        this.@width = @I.new(s.@width)
    }
}
`,a)].join("\n");
}

export function rangeProvider(ctx:RecordIndex,b:RecordBinding){
  const p=program(testProviderTokens(b.owner),b);
  emitted(ctx,b,p.ts);
  return {api:ctx.relative(b.owner,"api"),path:ctx.relative(b.owner),ops:p.ops,field:p.field};
}

export function rangeTables(tokens:Row,get:()=>RecordIndex){
  if(!["SmallVec","RangeInclusive","partition_point","ensure_contains_elem","IndexVec","pick2_mut"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["struct","fn","impl"]);
  if(!plan||plan.items[0]?.kind!=="struct")return;
  const ctx=get(),d=plan.items[0].d,b=binding(ctx.scope,d.row[d.start+1],"struct");
  need(b.owner===ctx.scope,"local range table");
  const p=program(tokens,b);
  ctx.provide(ctx.scope,"api",p.api);
  return p.ts;
}

function program(tokens:Row,b:RecordBinding){
  const plan=implementationItems(tokens,["struct","fn","impl"]);
  need(plan&&plan.items.map(x=>x.kind).join()==="struct,fn,fn,impl,struct,impl","range declarations");
  const [entry,lo,hi,block,table,expand]=plan.items;
  const s=b.owner,decl=entry.d,lower=lo.d,upper=hi.d;
  rowStorage(s);
  need(s.local&&decl&&s.primitive("usize")&&s.primitive("u32")&&s.primitive("bool")&&
    ["Option","None","Some","Iterator","Clone","TryInto","debug_assert","assert","assert_eq"].every(k=>s.prelude(k)&&!s.macro([k])),"range prelude");
  const scalars=indexScalars(binding(s,"Idx","trait"));
  need(scalars.has("usize")&&scalars.has("u32"),"range indices");
  for(const [path,ref] of Object.entries({
    Bound:"core::ops::range::Bound",RangeBounds:"core::ops::range::RangeBounds",RangeInclusive:"core::range::RangeInclusive",
    PhantomData:"core::marker::PhantomData",Step:"core::iter::range::Step",
    "std::cmp::min":"core::cmp::min","std::cmp::max":"core::cmp::max"
  }))need(s.find(path.split("::"))?.external===ref,"range source "+path);
  const vec=s.find(["SmallVec"]);
  need(vec?.external==="smallvec::SmallVec"||vec?.name==="SmallVec"&&vec.owner.id==="smallvec"&&vec.kind==="struct"&&
    vec.owner.registry?.startsWith("smallvec-1."),"small vector provider");
  const a:Capture={set:b.name};
  requireShape(decl.row,`#[derive(Debug,Clone)]pub struct @set<@I>{
    @map:SmallVec<[(u32,u32);2]>,@domain:usize,@data:PhantomData<@I>,}`,a);
  const impl=block.d.row,open=impl.indexOf("{"),ts:Row=[];
  requireShape(impl.slice(0,open),"impl<@I:Idx>@set<@I>",a);
  const docs=plan.notes(entry.at+entry.d.row.length);
  const steps=plan.notes(block.at+open);
  let pos=block.at+open+1;
  const methods=[...members(impl,open)],seen=new Set<string>();
  const operations:Capture={};
  for(const m of methods){
    const op=m.row[m.start+1];
    need(m.row[m.start]==="fn","range operation");
    need(!seen.has(op),"duplicate range method");seen.add(op);
    let code="",key="";
    for(const [role,pattern,render] of headers){
      const v=shape(m.row,pattern,{...a,...operations});
      if(!v)continue;
      if(role==="add")operations.push_range=v.push_range;
      if(role==="iter")operations.intervals=v.intervals;
      if(role==="last_in"){operations.upper=v.upper;operations.lower=v.lower;}
      const locals=Object.keys(v).filter(x=>!(x in a)&&!(x in operations)&&x!==role).map(k=>v[k]);
      distinct([...locals,"self","i","previous","assert","assert_eq",...imports]);
      key=role;code=substitute(render,v);break;
    }
    if(!code&&operations.push_range===op){
      key="push_range";
      const v={...a,...operations};
      code=insert(m.row,v);
      operations.check=v.check;operations.upper=v.upper;operations.lower=v.lower;
    }
    if(!code){
      const appended=appendRange(m.row,{...a,...operations});
      need(appended,"unsupported range operation "+op);
      key=appended.op;code=appended.code;
    }
    need(!operations[key]||operations[key]===op,"ambiguous range method");
    operations[key]=op;
    pos+=m.row.length;
    ts.push(...plan.notes(pos).map(l=>"    "+l),indent(code));
  }
  need(seen.size===headers.length+3&&operations.append&&operations.append_range&&operations.push_range&&headers.every(([role])=>operations[role]),"missing range methods");
  need(lower&&upper,"range helpers");
  const x={...operations},y={...operations};
  requireShape(lower.row,`#[inline]fn @lower<@T:Idx>(@r:impl RangeBounds<@T>)->u32{
    match @r.start_bound(){
      Bound::Included(@v)=>@v.index() as u32,
      Bound::Excluded(@v)=>@v.index() as u32+1,
      Bound::Unbounded=>0,
    }}`,x);
  requireShape(upper.row,`#[inline]fn @upper<@T:Idx>(@d:usize,@r:impl RangeBounds<@T>)->Option<u32>{
    let @v=match @r.end_bound(){
      Bound::Included(@v)=>@v.index() as u32,
      Bound::Excluded(@v)=>@v.index().checked_sub(1)? as u32,
      Bound::Unbounded=>@d.checked_sub(1)? as u32,
    };Some(@v)}`,y);
  distinct([x.r,x.v,"Bound"]);distinct([y.r,y.v,y.d,"Bound","checked_sub"]);
  distinct([a.set,a.I,operations.lower,operations.upper,...imports.slice(1),"Fields"]);
  const ids=[a.map,a.domain,a.data,...headers.map(([k])=>operations[k]),operations.push_range,operations.append,operations.append_range,"constructor","clone"];need(new Set(ids).size===ids.length,"range fields");
  const spec="./"+basename(s.file,".rs"),path=spec+".api";
  const mat=matrix(table.d.row,expand.d.row,{...a,...operations},n=>plan.notes(n+table.at));
  const clone=substitute(`    clone(): @set<@I> {
        let copy = @set.@make<@I>(this.@domain)
        copy.@map.clone_from(this.@map)
        return copy
    }`,{...a,...operations});
  const content=[
    "import { "+[a.I,...imports.slice(1),"Fields","assert","assert_eq","IndexVec","RowFields"].join(", ")+" } from "+JSON.stringify(path),"",
    ...docs,substitute("export interface @set<@I> { @map: SmallVec<[u32, u32]>; @domain: usize; @data: PhantomData<@I> }",a),"",
    substitute(`function @lower<@T extends Idx>(@r: RangeBounds<@T>): u32 {
    let @v = @r.start_bound()
    switch (@v.kind) {
        case Bound.Included: return @v.index() as u32
        case Bound.Excluded: return @v.index() as u32 + 1
        case Bound.Unbounded: return 0
    }
}`,x),"",
    substitute(`function @upper<@T extends Idx>(@d: usize, @r: RangeBounds<@T>): Option<u32> {
    let @v = @r.end_bound()
    switch (@v.kind) {
        case Bound.Included: return @v.index() as u32
        case Bound.Excluded: return checked_sub(@v.index(), 1)
        case Bound.Unbounded: return checked_sub(@d, 1)
    }
}`,y),"",
    ...steps,substitute("export class @set<@I extends Idx> extends Fields<@I> {",a),...ts,clone,"}","",mat.code,...plan.notes(Infinity)
  ].join("\n");
  const required=new Set(["Step","PhantomData","Bound","RangeBounds","RangeInclusive","SmallVec","Idx","IndexVec"]);
  for(const u of plan.groups.flat())need(required.delete(u.local)&&u.path.at(-1)===u.local,"interval use");
  need(!required.size,"missing interval use");
  return {api:fields(mat.a,spec),ts:content.trimEnd()+"\n",ops:operations,field:a.map};
}

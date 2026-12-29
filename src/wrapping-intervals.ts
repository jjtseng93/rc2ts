// Inclusive modular intervals over fixed-width ABI integers. Match methods
// independently, joining calls by the captured (possibly renamed) names.
import {bind,print,read,type Captures} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {ReceiverGraph} from "./receiver-contract";
import {members} from "./receiver-types";
import {attributes,declaration,type RecordIndex} from "./record-index";
import {sequenceDerives} from "./record-sequences";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const operations=["debug_as","full","contains","contains_range","with_start","with_end",
  "width","is_full_for","no_unsigned_wraparound","no_signed_wraparound","smallest_range_containing"];
const shapes=[
  [`pub(crate) fn @debug_as(&self, @size: Size, @signedness: Signedness) -> impl fmt::Debug { let @range =
    *self; fmt::from_fn(move |@f| { if @range == @WrappingRange::@full(@size) { @f.write_str( ".." ) } else
    if @signedness.is_signed() { let @start = @size.sign_extend(@range.@start); let @end =
    @size.sign_extend(@range.@end); if @start > @end { write!(@f, "(..={}) | ({}..)" , @end, @start) } else
    { write!(@f, "{}..={}" , @start, @end) } } else { write!(@f, "{:?}" , @range) } }) }`,
   `    public @debug_as(@size:Size,@signedness:Signedness){
        let self=this;
        let @range=self.clone();
        return fmt.from_fn(@f=>{
            if(@range.@end===@WrappingRange.@full(@size).@end&&@range.@start===0n){
                return @f.write_str("..");
            }else if(@signedness===Signedness.Signed){
                let @start=@size.sign_extend(@range.@start);
                let @end=@size.sign_extend(@range.@end);
                if(@start>@end){
                    return write(@f,"(..={}) | ({}..)",@end,@start);
                }else{
                    return write(@f,"{}..={}",@start,@end);
                }
            }else{
                return @range.fmt(@f);
            }
        });
    }`],
  [`pub fn @full(@size: Size) -> Self { Self { @start: 0, @end: @size.unsigned_int_max() } }`,
   `    public static @full(@size:Size){
        return new @WrappingRange(0n,@size.unsigned_int_max());
    }`],
  [`pub fn @contains(&self, @v: u128) -> bool { if self.@start <= self.@end { self.@start <= @v && @v <=
    self.@end } else { self.@start <= @v || @v <= self.@end } }`,
   `    public @contains(@v:u128):bool{
        let self=this;
        if(self.@start<=self.@end){
            return self.@start<=@v&&@v<=self.@end;
        }else{
            return self.@start<=@v||@v<=self.@end;
        }
    }`],
  [`pub fn @contains_range(&self, @other: Self, @size: Size) -> bool { if self.@is_full_for(@size) { true }
    else { let @trunc = |x| @size.truncate(x); let @delta = self.@start; let @max =
    @trunc(self.@end.wrapping_sub(@delta)); let @other_start = @trunc(@other.@start.wrapping_sub(@delta));
    let @other_end = @trunc(@other.@end.wrapping_sub(@delta)); (@other_start <= @other_end) && (@other_end
    <= @max) } }`,
   `    public @contains_range(@other:@WrappingRange,@size:Size):bool{
        let self=this;
        if(self.@is_full_for(@size)){
            return true;
        }else{
            let @trunc=(x:u128)=>@size.truncate(x);
            let @delta=self.@start;
            let @max=@trunc(u128.wrapping_sub(self.@end,@delta));
            let @other_start=@trunc(u128.wrapping_sub(@other.@start,@delta));
            let @other_end=@trunc(u128.wrapping_sub(@other.@end,@delta));
            return (@other_start<=@other_end)&&(@other_end<=@max);
        }
    }`],
  [`pub(crate) fn @with_start(mut self, @start: u128) -> Self { self.@start = @start; self }`,
   `    public @with_start(@start:u128){
        let self=this.clone();
        self.@start=@start;
        return self;
    }`],
  [`pub(crate) fn @with_end(mut self, @end: u128) -> Self { self.@end = @end; self }`,
   `    public @with_end(@end:u128){
        let self=this.clone();
        self.@end=@end;
        return self;
    }`],
  [`pub fn @width(&self, @size: Size) -> u128 { @size.truncate(u128::wrapping_sub(self.@end, self.@start))
    }`,
   `    public @width(@size:Size):u128{
        let self=this;
        return @size.truncate(u128.wrapping_sub(self.@end,self.@start));
    }`],
  [`pub fn @is_full_for(&self, @size: Size) -> bool { let @max_value = @size.unsigned_int_max();
    debug_assert!(self.@start <= @max_value && self.@end <= @max_value); self.@start ==
    (self.@end.wrapping_add(1) & @max_value) }`,
   `    public @is_full_for(@size:Size):bool{
        let self=this;
        let @max_value=@size.unsigned_int_max();
        if(#checked)debug_assert(self.@start<=@max_value&&self.@end<=@max_value);
        return self.@start===(u128.wrapping_add(self.@end,1n)&@max_value);
    }`],
  [`pub fn @no_unsigned_wraparound(&self, @size: Size) -> Result<bool, RangeFull> { if
    self.@is_full_for(@size) { Err(..) } else { Ok(self.@start <= self.@end) } }`,
   `    public @no_unsigned_wraparound(@size:Size):Result<bool,RangeFull>{
        let self=this;
        if(self.@is_full_for(@size)){return Err(RangeFull)}else{return Ok(self.@start<=self.@end)}
    }`],
  [`pub fn @no_signed_wraparound(&self, @size: Size) -> Result<bool, RangeFull> { if
    self.@is_full_for(@size) { Err(..) } else { let @start: i128 = @size.sign_extend(self.@start); let
    @end: i128 = @size.sign_extend(self.@end); Ok(@start <= @end) } }`,
   `    public @no_signed_wraparound(@size:Size):Result<bool,RangeFull>{
        let self=this;
        if(self.@is_full_for(@size)){
            return Err(RangeFull);
        }else{
            let @start:i128=@size.sign_extend(self.@start);
            let @end:i128=@size.sign_extend(self.@end);
            return Ok(@start<=@end);
        }
    }`],
  [`pub fn @smallest_range_containing(@values: impl IntoIterator<Item = u128>, @size: Size,) ->
    Option<Self> { let mut @values: Vec<_> = @values.into_iter().collect(); let (@min, @max) =
    @values.iter().copied().map(|x| (x, x)).reduce(|a, b| (u128::min(a.0, b.0), u128::max(a.1, b.1)))?;
    assert!(@max <= @size.unsigned_int_max(), @@msg); let @obvious_range = @WrappingRange { @start: @min,
    @end: @max }; let @half_range = 1 <<(@size.bits() - 1); if @max - @min <= @half_range { return
    Some(@obvious_range); } @values.sort_unstable(); let @wraparound_ranges =
    @values.array_windows::<2>().filter_map(|&[@end, @start]| (@start != @end).then_some(@WrappingRange {
    @start, @end })); iter::chain(iter::once(@obvious_range), @wraparound_ranges).min_by_key(|@r|
    @r.@width(@size)) }`,
   `    public static @smallest_range_containing(input:Iterable<u128>,@size:Size):Option<@WrappingRange>{
        let @values=[...input];
        if(!@values.length)return None;
        let @min=BigInt(@values[0]),@max=@min;for(let x of @values){@min=BigInt(u128.min(@min,x));@max=BigInt(u128.max(@max,x));}
        assert(@max<=@size.unsigned_int_max(),"Value "+@max+" is too big for Size("+@size.bytes()+" bytes)");
        let @obvious_range=new @WrappingRange(@min,@max);
        let @half_range=1n<<(@size.bits()-1n);
        if(@max-@min<=@half_range){
            return Some(@obvious_range);
        }
        @values.sort((a,b)=>a===b?0:a<b?-1:1);
        let @wraparound_ranges=array_windows(@values,2).filter_map(([@end,@start])=>BigInt(@start)!==BigInt(@end)?new @WrappingRange(BigInt(@start),BigInt(@end)):None);
        return iter.chain(iter.once(@obvious_range),@wraparound_ranges).min_by_key(@r=>@r.@width(@size));
    }`],
  [`fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result { if self.@start > self.@end { write!(fmt,
    "(..={}) | ({}..)" , self.@end, self.@start)?; } else { write!(fmt, "{}..={}" , self.@start,
    self.@end)?; } Ok(()) }`,
   `    fmt(fmt:fmt.Formatter):fmt.Result{
        let self=this;
        if(self.@start>self.@end){
            return write(fmt,"(..={}) | ({}..)",self.@end,self.@start);
        }else{
            return write(fmt,"{}..={}",self.@start,self.@end);
        }
    }`],
] as const;

function methods(rows:Row[],base:Captures,checked:boolean){
  const used=new Set<number>();
  const names={...base};
  const out=rows.map(row=>{
    for(let i=0;i<shapes.length;i++){
      const [shape,body]=shapes[i];
      const a=bind(row,shape,names);
      if(!a)continue;
      need(!used.has(i),"duplicate interval method");
      used.add(i);
      for(const k of operations)if(a[k])names[k]=a[k];
      const locals=Object.keys(a).filter(k=>k!=="msg"&&!operations.includes(k)).map(k=>a[k][0]);
      distinct([...locals,"self","x","BigInt","input","Size","Signedness","fmt","iter","write","u128",
        "array_windows","None","Some","assert","debug_assert","RangeFull","Ok","Err"]);
      if(a.msg)need(a.msg[0]===JSON.stringify("Value {"+a.max[0]+":?} is too big for {"+a.size[0]+":?}"),"interval size diagnostic");
      return print(a,body.replace("#checked",String(checked)));
    }
    throw SyntaxError("unsupported interval method "+row.slice(0,16).join(" "));
  });
  need(used.size===shapes.length,"missing interval operation");
  distinct([...Object.values(names).map(s=>s[0]),"clone","fmt","input","Size","Signedness"]);
  return out;
}

export function scalarIntervals(ctx:RecordIndex){
  const s=ctx.scope;
  const abi=definition(s,"Size","struct","rustc_abi");
  signature(abi,"impl Signedness { pub fn is_signed(self)->bool{match self{Self::Signed=>true,Self::Unsigned=>false,}}");
  signature(abi,'impl fmt::Debug for Size {fn fmt(&self,f:&mut fmt::Formatter<\'_>)->fmt::Result{write!(f,"Size({} bytes)",self.bytes())}}');
  const reg=abi.find(["Reg"]);
  need(reg?.owner.id==="rustc_abi::callconv::reg"&&reg.name==="Reg"&&reg.kind==="struct","scalar root");
  const graph=new ReceiverGraph({...ctx,scope:reg.owner},reg);
  const part=graph.sections.get(abi);
  need(part&&part.spec==="@/rustc_abi/scalars"&&!part.imports.size,"missing scalar dependency");
  const {source,ts}=part.output();
  need(ts.includes("sign_extend(")&&ts.includes("truncate(")&&ts.includes("unsigned_int_max("),"incomplete integer API");
  checkSimilarity(part.spec,source,ts);
  ctx.provide(abi,part.key,ts,part.spec);
}

export function wrappingIntervals(tokens:Row,open:(()=>RecordIndex)|undefined,checked:boolean){
  if(!open||!["RangeFull","Signedness","wrapping_sub","sign_extend","array_windows"].every(t=>tokens.includes(t)))return;
  const {header,imports,items,footer}=sections(tokens);
  const prefix="use std::ops::RangeFull; use std::{fmt,iter}; ";
  const tail="use crate::{Signedness,Size};";
  const stable=bind(imports,prefix+"use crate::StableHash; "+tail);
  if(!stable&&!bind(imports,prefix+tail))return;
  need(items.length===3,"unexpected interval items");
  const [data,impl,debug]=items.map(i=>i.body),d=declaration(data);
  const a=read(data.slice(attributes(data).end),"pub struct @WrappingRange{pub @start:u128,pub @end:u128,}");
  read(impl,"impl @WrappingRange @@methods",a);
  read(debug,"impl fmt::Debug for @WrappingRange @@methods",a);
  const ctx=open(),s=ctx.scope,used=new Set<string>();
  const range=s.find(["RangeFull"])?.external;
  need(range==="std::ops::RangeFull"||range==="core::ops::range::RangeFull","unexpected range origin");
  sequenceDerives(s,d.attrs,used);
  need(used.size===Number(!!stable)&&(!stable||used.has("StableHash"))&&
    d.attrs.some(row=>bind(row,"derive(Clone,Copy,PartialEq,Eq,Hash)")),"interval traits");
  const trait=[...members(debug,6)];
  need(trait.length===1&&trait[0].row[trait[0].start+1]==="fmt","Debug implementation");
  const declarations=[...members(impl,2),...trait];
  need(declarations.every(d=>d.attrs.every(at=>bind(at,"inline")||bind(at,"inline(always)"))),"interval method attribute");
  const body=methods(declarations.map(d=>d.row.slice(attributes(d.row).end)),a,checked);
  definition(ctx.scope,"Signedness","enum","rustc_abi");
  scalarIntervals(ctx);
  return [...header,`import {RangeFull,fmt,byKey as iter,array_windows,u128,i128,bool,Result,success as Ok,failure as Err,debug_assert,assert,write_pair as write,Option,None,Some} from "@rc2ts/compat/range";
import {Signedness,Size} from "@/rustc_abi/scalars";`,"",
    ...items[0].docs,...items[0].comments,
    print(a,`export class @WrappingRange{
    constructor(public @start:u128,public @end:u128){}
    clone(){return new @WrappingRange(this.@start,this.@end)}`),
    ...items.slice(1).flatMap(i=>[...i.docs,...i.comments]),...body,"}",...footer,""].join("\n");
}

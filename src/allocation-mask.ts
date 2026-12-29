// Translate the range and bit-vector operations used by allocation observers.
// Only the selected methods contribute to a projection. In particular the
// storage format, hashing and copying algorithms are not provided by it.
import {rustTokens} from "./rust";
import {posix} from "node:path";
import {print,read} from "./choice-head";
import {distinct,definition} from "./expansion-bridge";
import {implMethods,item} from "./fragment";
import {signature} from "./lint-handler";
import type {RecordScope,RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Row} from "./item-syntax";

function rewrite(row:Row,pattern:string,code:string){
  // A repeated identifier must bind to the same Rust token throughout
  // its declaration, including guards and branches sharing the name.
  const captures=read(row,pattern);
  distinct(["self","Self","Size","AllocRange","InitMask","InitMaskMaterialized","InitChunkIter","InitChunk","InitMaskBlocks",
    "u64","u128","usize","Range","iter","Vec","Some","None","Err","Ok","panic","assert","assert_eq","BigInt",
    "lhs","rhs",...Object.values(captures).map(v=>v[0])]);
  for(const [name,[alias]] of Object.entries(captures)){
    if(name!==alias)need(!rustTokens(pattern).includes(alias),"captured an existing allocation binding");
  }
  return print(captures,code);
}

function allocationRanges(ctx:RecordIndex,allocation:RecordScope){
  const t=allocation.source().tokens;
  definition(allocation,"Size","struct","rustc_abi");
  signature(allocation,"use std::ops::{Deref,DerefMut,Range};");
  signature(allocation,"use rustc_abi::{Align,HasDataLayout,Size};");
  const source=["use std::ops::Range;use rustc_abi::Size;"];
  const out=['import {Range,usize,assert} from "@rc2ts/mir";','import {Size} from "@/rustc_abi/scalars";'];
  function add(row:Row,pattern:string,code:string){
    source.push(row.join(" "));
    out.push(rewrite(row,pattern,code));
  }
  add(item(t,"struct","AllocRange").tokens,"pub struct AllocRange{pub start:Size,pub size:Size,}",
    "export type AllocRange={start:Size,size:Size}");
  add(item(t,"fn","alloc_range").tokens,
    "pub fn alloc_range(start:Size,size:Size)->AllocRange{AllocRange{start,size}}",
    "export function alloc_range(start:Size,size:Size):AllocRange{return {start,size}}");
  out.push("export namespace AllocRange{");
  function from(type:string,expr:string,method:string,body:string){
    const head="impl From<Range<"+type+">> for AllocRange";
    const pattern="fn from(@r:Range<"+type+">)->Self{"+expr+"}";
    const found=allocation.source().implementations;
    const row=found.find(d=>d.row.slice(d.start,d.row.indexOf("{")).join("")===head.replaceAll(" ",""));
    need(row,"missing "+head);
    add(row.row.slice(row.start),head+"{#[inline]"+pattern+"}"," export function "+method+"(@r:Range<"+type+">){\n    return "+body+"\n }");
  }
  from("Size","alloc_range(@r.start,@r.end-@r.start)","from","alloc_range(@r.start,@r.end.sub(@r.start))");
  from("usize","AllocRange::from(Size::from_bytes(@r.start)..Size::from_bytes(@r.end))","from_usize",
    "AllocRange.from(new Range(Size.from_bytes(@r.start),Size.from_bytes(@r.end)))");
  add(item(t,"impl","AllocRange").tokens,
    `impl AllocRange{
      #[inline(always)] pub fn end(self)->Size{self.start+self.size}
      #[inline] pub fn subrange(self,@subrange:AllocRange)->AllocRange{
        let @sub_start=self.start+@subrange.start;
        let @range=alloc_range(@sub_start,@subrange.size);
        assert!(@range.end()<=self.end(),"access outside the bounds for given AllocRange");
        @range
      }
    }`,` export function end(self:AllocRange):Size{return self.start.add(self.size)}
 export function subrange(self:AllocRange,@subrange:AllocRange):AllocRange{
    let @sub_start=self.start.add(@subrange.start);
    let @range=alloc_range(@sub_start,@subrange.size);
    assert(end(@range).bytes()<=end(self).bytes(),"access outside the bounds for given AllocRange");
    return @range
 }`);
  out.push("}","");
  const ts=out.join("\n");
  checkSimilarity(allocation.id+"::AllocRange",source.join("\n"),ts);
  ctx.provide(allocation,"ranges",ts);
  return ctx.relative(allocation,"ranges");
}

export function initMask(ctx:RecordIndex,mask:RecordScope){
  const allocation=mask.parent?.();
  need(allocation&&definition(mask,"AllocRange","struct",allocation.id)===allocation,"foreign mask range");
  definition(mask,"Size","struct","rustc_abi");
  const ranges=allocationRanges(ctx,allocation);
  const path=ctx.relative(mask,"mask");
  const relative=posix.relative(posix.dirname(path),ranges);
  const spec=relative.startsWith(".")?relative:"./"+relative;
  const t=mask.source().tokens;
  signature(mask,"use std::ops::Range;use std::{hash,iter};use rustc_abi::Size;");
  signature(mask,"use rustc_span::bug;use super::AllocRange;type Block=u64;");
  const source=["use std::ops::Range;use std::iter;use rustc_abi::Size;use rustc_span::bug;use super::AllocRange;type Block=u64;"];
  const out=['import {Range,iter,Vec} from "@rc2ts/mir";',
    'import {Size} from "@/rustc_abi/scalars";',
    'import {usize,u64,u128,bool,Option,Result,Err,Ok,None,Some,assert,assert_eq,panic} from "@rc2ts/compat";',
    'import {AllocRange} from "'+spec+'";',"type Block=u64;",""];
  function declaration(kind:string,name:string,pattern:string){
    const row=item(t,kind,name).tokens;
    read(row,pattern);
    source.push(row.join(" "));
  }
  declaration("struct","InitMask","pub struct InitMask{blocks:InitMaskBlocks,len:Size,}");
  declaration("enum","InitMaskBlocks","enum InitMaskBlocks{Lazy{state:bool,},Materialized(InitMaskMaterialized),}");
  let methods:Row=[];
  function impl(name:string,anchor:string){
    methods=implMethods(t,name,anchor);
    const heads=mask.source().implementations.filter(d=>d.row.slice(d.start,d.row.indexOf("{")).join(" ")==="impl "+name);
    need(heads.some(d=>d.row.slice(d.row.indexOf("{")+1,-1).join(" ")===methods.join(" ")),"foreign or conditional mask methods");
    source.push("impl "+name+"{");
  }
  function emit(method:string,pattern:string,code:string){
    const row=item(methods,"fn",method).tokens;
    source.push(row.join(" "));
    out.push(rewrite(row,pattern,code));
  }
  out.push(`class InitMaskBlocks{
 constructor(public state:bool,public blocks:InitMaskMaterialized|null){}
 static Lazy(state:bool){return new InitMaskBlocks(state,null)}
 static Materialized(blocks:InitMaskMaterialized){return new InitMaskBlocks(false,blocks)}
}
export class InitMask{
 constructor(public blocks:InitMaskBlocks, public len:Size){}`);
  impl("InitMask","materialize_blocks");
  emit("new",`pub fn new(@size: Size, state: bool) -> Self {
      let blocks = InitMaskBlocks::Lazy { state };
      InitMask { len: @size, blocks }
    }`,` public static new(@size:Size,state:bool){
    let blocks=InitMaskBlocks.Lazy(state);
    return new InitMask(blocks,@size)
 }`);
  emit("is_range_initialized",`pub fn is_range_initialized(&self, @range: AllocRange) -> Result<(), AllocRange> {
      let @end = @range.end();
      if @end > self.len {
        return Err(AllocRange::from(self.len..end));
      }
      match self.blocks {
        InitMaskBlocks::Lazy { state } => {
          if state { Ok(()) } else { Err(@range) }
        }
        InitMaskBlocks::Materialized(ref blocks) => {
          blocks.is_range_initialized(@range.start, @end)
        }
      }
    }`,` public is_range_initialized(@range:AllocRange):Result<void,AllocRange>{let self=this;
    let @end=AllocRange.end(@range);
    if(@end.bytes()>self.len.bytes()){
        return Err(AllocRange.from(new Range(self.len,@end)));
    }
    if(self.blocks.blocks===null){
        return self.blocks.state?Ok(undefined):Err(@range)
    }
    return self.blocks.blocks.is_range_initialized(@range.start,@end)
 }`);
  emit("set_range",`pub fn set_range(&mut self, @range: AllocRange, @new_state: bool) {
      let @start = @range.start;
      let @end = @range.end();
      let @is_full_overwrite = @start == Size::ZERO && @end >= self.len;
      match self.blocks {
        InitMaskBlocks::Lazy { ref mut state } if @is_full_overwrite => {
          *state = @new_state;
          self.len = @end;
        }
        InitMaskBlocks::Materialized(_) if @is_full_overwrite => {
          self.blocks = InitMaskBlocks::Lazy { state: @new_state };
          self.len = @end;
        }
        InitMaskBlocks::Lazy { state } if state == @new_state => {
          if @end > self.len {
            self.len = @end;
          }
        }
        _ => {
          let @len = self.len;
          let @blocks = self.materialize_blocks();
          if @end <= @len {
            @blocks.set_range_inbounds(@start, @end, @new_state);
          } else {
            if @start < @len {
              @blocks.set_range_inbounds(@start, @len, @new_state);
            }
            @blocks.grow(@len, @end - @len, @new_state);
            self.len = @end;
          }
        }
      }
    }`,` public set_range(@range:AllocRange,@new_state:bool){let self=this;
    let @start=@range.start;
    let @end=AllocRange.end(@range);
    let @is_full_overwrite=@start.bytes()===Size.ZERO.bytes()&&@end.bytes()>=self.len.bytes();
    if(self.blocks.blocks===null&&@is_full_overwrite){
        self.blocks.state=@new_state;
        self.len=@end;
    }else if(@is_full_overwrite){
        self.blocks=InitMaskBlocks.Lazy(@new_state);
        self.len=@end;
    }else if(self.blocks.blocks===null&&self.blocks.state===@new_state){
        if(@end.bytes()>self.len.bytes()){
            self.len=@end;
        }
    }else{
        let @len=self.len;
        let @blocks=self.materialize_blocks();
        if(@end.bytes()<=@len.bytes()){
            @blocks.set_range_inbounds(@start,@end,@new_state);
        }else{
            if(@start.bytes()<@len.bytes()){
                @blocks.set_range_inbounds(@start,@len,@new_state);
            }
            @blocks.grow(@len,@end.sub(@len),@new_state);
            self.len=@end;
        }
    }
 }`);
  emit("materialize_blocks",`fn materialize_blocks(&mut self) -> &mut InitMaskMaterialized {
      if let InitMaskBlocks::Lazy { state } = self.blocks {
        self.blocks = InitMaskBlocks::Materialized(InitMaskMaterialized::new(self.len, state));
      }
      let InitMaskBlocks::Materialized(ref mut @blocks) = self.blocks else {
        bug!("initmask blocks must be materialized here")
      };
      @blocks
    }`,` private materialize_blocks():InitMaskMaterialized{let self=this;
    if(self.blocks.blocks===null){
        let state=self.blocks.state;
        self.blocks=InitMaskBlocks.Materialized(InitMaskMaterialized.new(self.len,state));
    }
    let @blocks=self.blocks.blocks;
    if(@blocks===null)panic("initmask blocks must be materialized here");
    return @blocks
 }`);
  emit("get",`pub fn get(&self, @idx: Size) -> bool {
      match self.blocks {
        InitMaskBlocks::Lazy { state } => state,
        InitMaskBlocks::Materialized(ref blocks) => blocks.get(@idx),
      }
    }`,` public get(@idx:Size):bool{let self=this;
    return self.blocks.blocks===null?self.blocks.state:self.blocks.blocks.get(@idx)
 }`);
  source.push("}");
  declaration("struct","InitMaskMaterialized","struct InitMaskMaterialized{blocks:Vec<Block>,}");
  impl("InitMaskMaterialized","bit_index");
  read(methods.slice(0,7),"const BLOCK_SIZE:u64=64;");
  source.push(methods.slice(0,7).join(" "));
  out.push(`}

class InitMaskMaterialized{
 constructor(public blocks:Vec){}
 static get BLOCK_SIZE():u64{return 64n}`);
  emit("new",`fn new(@size: Size, @state: bool) -> Self {
      let mut @m = InitMaskMaterialized { blocks: vec![] };
      @m.grow(Size::ZERO, @size, @state);
      @m
    }`,` static new(@size:Size,@state:bool){
    let @m=new InitMaskMaterialized(new Vec());
    @m.grow(Size.ZERO,@size,@state);
    return @m
 }`);
  emit("bit_index",`fn bit_index(@bits: Size) -> (usize, usize) {
      let @bits = @bits.bytes();
      let @a = @bits / Self::BLOCK_SIZE;
      let @b = @bits % Self::BLOCK_SIZE;
      (usize::try_from(@a).unwrap(), usize::try_from(@b).unwrap())
    }`,` static bit_index(@bits:Size):[usize,usize]{
    let @a=@bits.bytes()/Self.BLOCK_SIZE;
    let @b=@bits.bytes()%Self.BLOCK_SIZE;
    return [usize.try_into(@a).unwrap(),usize.try_into(@b).unwrap()]
 }`);
  emit("size_from_bit_index",`fn size_from_bit_index(@block: impl TryInto<u64>, @bit: impl TryInto<u64>) -> Size {
      let @block = @block.try_into().ok().unwrap();
      let @bit = @bit.try_into().ok().unwrap();
      Size::from_bytes(@block * Self::BLOCK_SIZE + @bit)
    }`,` static size_from_bit_index(@block:usize,@bit:usize):Size{
    let lhs=u64.try_into(@block).ok().unwrap();
    let rhs=u64.try_into(@bit).ok().unwrap();
    return Size.from_bytes(lhs*Self.BLOCK_SIZE+rhs)
 }`);
  emit("is_range_initialized",`fn is_range_initialized(&self, @start: Size, @end: Size) -> Result<(), AllocRange> {
      let @uninit_start = self.find_bit(@start, @end, false);
      match @uninit_start {
        Some(@uninit_start) => {
          let @uninit_end = self.find_bit(@uninit_start, @end, true).unwrap_or(@end);
          Err(AllocRange::from(@uninit_start..uninit_end))
        }
        None => Ok(()),
      }
    }`,` is_range_initialized(@start:Size,@end:Size):Result<void,AllocRange>{let self=this;
    let @uninit_start=self.find_bit(@start,@end,false);
    if(@uninit_start!==None){
        let @uninit_end=self.find_bit(@uninit_start,@end,true)??@end;
        return Err(AllocRange.from(new Range(@uninit_start,@uninit_end)))
    }
    return Ok(undefined)
 }`);
  emit("set_range_inbounds",`fn set_range_inbounds(&mut self, @start: Size, @end: Size, @new_state: bool) {
      let (@block_a, @bit_a) = Self::bit_index(@start);
      let (@block_b, @bit_b) = Self::bit_index(@end);
      if @block_a == @block_b {
        let @range = if @bit_b == 0 {
          u64::MAX << @bit_a
        } else {
          (u64::MAX << @bit_a) & (u64::MAX >> (64 - @bit_b))
        };
        if @new_state {
          self.blocks[@block_a] |= @range;
        } else {
          self.blocks[@block_a] &= !@range;
        }
        return;
      }
      if @new_state {
        self.blocks[@block_a] |= u64::MAX << @bit_a;
        if @bit_b != 0 {
          self.blocks[@block_b] |= u64::MAX >> (64 - @bit_b);
        }
        for @block in (@block_a + 1)..block_b {
          self.blocks[@block] = u64::MAX;
        }
      } else {
        self.blocks[@block_a] &= !(u64::MAX << @bit_a);
        if @bit_b != 0 {
          self.blocks[@block_b] &= !(u64::MAX >> (64 - @bit_b));
        }
        for @block in (@block_a + 1)..block_b {
          self.blocks[@block] = 0;
        }
      }
    }`,` set_range_inbounds(@start:Size,@end:Size,@new_state:bool){let self=this;
    let [@block_a,@bit_a]=Self.bit_index(@start);
    let [@block_b,@bit_b]=Self.bit_index(@end);
    if(@block_a===@block_b){
        let @range=@bit_b===0?
            u64.MAX<<BigInt(@bit_a):
            (u64.MAX<<BigInt(@bit_a))&(u64.MAX>>BigInt(64-@bit_b));
        if(@new_state){
            self.blocks.or(@block_a,@range);
        }else{
            self.blocks.and(@block_a,~@range);
        }
        return;
    }
    if(@new_state){
        self.blocks.or(@block_a,u64.MAX<<BigInt(@bit_a));
        if(@bit_b!==0){
            self.blocks.or(@block_b,u64.MAX>>BigInt(64-@bit_b));
        }
        for(let @block=@block_a+1;@block<@block_b;@block++){
            self.blocks.set(@block,u64.MAX);
        }
    }else{
        self.blocks.and(@block_a,~(u64.MAX<<BigInt(@bit_a)));
        if(@bit_b!==0){
            self.blocks.and(@block_b,~(u64.MAX>>BigInt(64-@bit_b)));
        }
        for(let @block=@block_a+1;@block<@block_b;@block++){
            self.blocks.set(@block,0n);
        }
    }
 }`);
  emit("get",`fn get(&self, @i: Size) -> bool {
      let (@block, @bit) = Self::bit_index(@i);
      (self.blocks[@block] & (1 << @bit)) != 0
    }`,` get(@i:Size):bool{let self=this;
    let [@block,@bit]=Self.bit_index(@i);
    return (self.blocks.get(@block)&(1n<<BigInt(@bit)))!==0n
 }`);
  emit("grow",`fn grow(&mut self, @len: Size, @amount: Size, @new_state: bool) {
      if @amount.bytes() == 0 {
        return;
      }
      let @unused_trailing_bits =
        u64::try_from(self.blocks.len()).unwrap() * Self::BLOCK_SIZE - @len.bytes();
      if @amount.bytes() > @unused_trailing_bits {
        let @additional_blocks = @amount.bytes() / Self::BLOCK_SIZE + 1;
        let @block = if @new_state { u64::MAX } else { 0 };
        self.blocks
          .extend(iter::repeat(@block).take(usize::try_from(@additional_blocks).unwrap()));
      }
      if @unused_trailing_bits > 0 {
        let @in_bounds_tail = Size::from_bytes(@unused_trailing_bits);
        self.set_range_inbounds(@len, @len + @in_bounds_tail, @new_state);
      }
    }`,` grow(@len:Size,@amount:Size,@new_state:bool){let self=this;
    if(@amount.bytes()===0n){
        return;
    }
    let @unused_trailing_bits=u64.try_into(self.blocks.length).ok().unwrap()*Self.BLOCK_SIZE-@len.bytes();
    if(@amount.bytes()>@unused_trailing_bits){
        let @additional_blocks=@amount.bytes()/Self.BLOCK_SIZE+1n;
        let @block=@new_state?u64.MAX:0n;
        self.blocks.extend(iter.repeat(@block).take(usize.try_into(@additional_blocks).unwrap()));
    }
    if(@unused_trailing_bits>0n){
        let @in_bounds_tail=Size.from_bytes(@unused_trailing_bits);
        self.set_range_inbounds(@len,@len.add(@in_bounds_tail),@new_state);
    }
 }`);
  emit("find_bit",`fn find_bit(&self, start: Size, end: Size, is_init: bool) -> Option<Size> {
      fn find_bit_fast(
        init_mask: &InitMaskMaterialized,
        start: Size,
        end: Size,
        is_init: bool,
      ) -> Option<Size> {
        fn search_block(
          @bits: Block,
          @block: usize,
          @start_bit: usize,
          is_init: bool,
        ) -> Option<Size> {
          let @bits = if is_init { @bits } else { !@bits };
          let @bits = @bits & (!0 << @start_bit);
          if @bits == 0 {
            None
          } else {
            let @bit = @bits.trailing_zeros();
            Some(InitMaskMaterialized::size_from_bit_index(@block, @bit))
          }
        }
        if start >= end {
          return None;
        }
        let (@start_block, @start_bit) = InitMaskMaterialized::bit_index(start);
        let @end_inclusive = Size::from_bytes(end.bytes() - 1);
        let (@end_block_inclusive, _) = InitMaskMaterialized::bit_index(@end_inclusive);
        if let Some(@i) =
          search_block(init_mask.blocks[@start_block], @start_block, @start_bit, is_init)
        {
          if @i < end {
            return Some(@i);
          } else {
            return None;
          }
        }
        if @start_block < @end_block_inclusive {
          for (&@bits, @block) in init_mask.blocks[@start_block + 1..end_block_inclusive + 1]
            .iter()
            .zip(@start_block + 1..)
          {
            if let Some(@i) = search_block(@bits, @block, 0, is_init) {
              if @i < end {
                return Some(@i);
              } else {
                return None;
              }
            }
          }
        }
        None
      }
      fn find_bit_slow(
        init_mask: &InitMaskMaterialized,
        start: Size,
        end: Size,
        is_init: bool,
      ) -> Option<Size> {
        (start..end).find(|&@i| init_mask.get(@i) == is_init)
      }
      let @result = find_bit_fast(self, start, end, is_init);
      debug_assert_eq!(
        @result,
        find_bit_slow(self, start, end, is_init),
        "optimized implementation of find_bit is wrong for start={start:?} end={end:?} is_init={is_init} init_mask={self:#?}"
      );
      @result
    }`,` find_bit(start:Size,end:Size,is_init:bool):Option<Size>{let self=this;
    function find_bit_fast(init_mask:InitMaskMaterialized,start:Size,end:Size,is_init:bool):Option<Size>{
        function search_block(@bits:Block,@block:usize,@start_bit:usize,is_init:bool):Option<Size>{
            @bits=is_init?@bits:BigInt.asUintN(64,~BigInt(@bits));
            @bits=BigInt(@bits)&(~0n<<BigInt(@start_bit));
            if(@bits===0n){
                return None
            }else{
                let @bit=u128.trailing_zeros(@bits);
                return Some(InitMaskMaterialized.size_from_bit_index(@block,@bit))
            }
        }
        if(start.bytes()>=end.bytes()){return None;}
        let [@start_block,@start_bit]=InitMaskMaterialized.bit_index(start);
        let @end_inclusive=Size.from_bytes(end.bytes()-1n);
        let [@end_block_inclusive, _]=InitMaskMaterialized.bit_index(@end_inclusive);
        let @i=search_block(init_mask.blocks.get(@start_block),@start_block,@start_bit,is_init);
        if(@i!==None){
            if(@i.bytes()<end.bytes()){return Some(@i);}
            else{return None;}
        }
        if(@start_block<@end_block_inclusive){
            for(let @block=@start_block+1;@block<@end_block_inclusive+1;@block++){
                let @bits=init_mask.blocks.get(@block);
                let @i=search_block(@bits,@block,0,is_init);
                if(@i!==None){
                    if(@i.bytes()<end.bytes()){return Some(@i);}
                    else{return None;}
                }
            }
        }
        return None
    }
    function find_bit_slow(init_mask:InitMaskMaterialized,start:Size,end:Size,is_init:bool):Option<Size>{
        for(let @i=start.bytes();@i<end.bytes();@i++){
            if(init_mask.get(Size.from_bytes(@i))===is_init)return Size.from_bytes(@i)
        }
        return None
    }
    let @result=find_bit_fast(self,start,end,is_init);
    assert_eq(@result?.bytes()??None,find_bit_slow(self,start,end,is_init)?.bytes()??None,
    "optimized implementation of find_bit is wrong for start={start:?} end={end:?} is_init={is_init} init_mask={self:#?}");
    return @result
 }`);
  source.push("}");
  declaration("enum","InitChunk","pub enum InitChunk{Init(Range<Size>),Uninit(Range<Size>),}");
  out.push(`}


const Self=InitMaskMaterialized;
export class InitChunk{
 private constructor(private init:bool,private r:Range<Size>){}
 static Init(r:Range<Size>){return new InitChunk(true,r)}
 static Uninit(r:Range<Size>){return new InitChunk(false,r)}`);
  impl("InitChunk","is_init");
  emit("is_init",`pub fn is_init(&self) -> bool {
      match self {
        Self::Init(_) => true,
        Self::Uninit(_) => false,
      }
    }`,` public is_init():bool{return this.init}`);
  emit("range",`pub fn range(&self) -> Range<Size> {
      match self {
        Self::Init(@r) => @r.clone(),
        Self::Uninit(@r) => @r.clone(),
      }
    }`,` public range():Range<Size>{return new Range(this.r.start,this.r.end)}`);
  source.push("}");
  out.push(`}`);
  impl("InitMask","range_as_init_chunks");
  emit("range_as_init_chunks",`pub fn range_as_init_chunks(&self, @range: AllocRange) -> InitChunkIter<'_> {
      let start = @range.start;
      let end = @range.end();
      assert!(end <= self.len);
      let is_init = if start < end {
        self.get(start)
      } else {
        false
      };
      InitChunkIter { init_mask: self, is_init, start, end }
    }`,`export function range_as_init_chunks(self:InitMask,@range:AllocRange):InitChunkIter{
    let start=@range.start;
    let end=AllocRange.end(@range);
    assert(end.bytes()<=self.len.bytes());
    let is_init=start.bytes()<end.bytes()?self.get(start):false;
    return new InitChunkIter(self,is_init,start,end)
 }`);
  source.push("}");
  declaration("struct","InitChunkIter","pub struct InitChunkIter<'a>{init_mask:&'a InitMask,is_init:bool,start:Size,end:Size,}");
  signature(mask,"impl<'a> Iterator for InitChunkIter<'a>{type Item=InitChunk;");
  methods=implMethods(t,"InitChunkIter","next");
  source.push("impl<'a> Iterator for InitChunkIter<'a>{type Item=InitChunk;");
  out.push(`export class InitChunkIter{
 constructor(private init_mask:InitMask, private is_init:bool, private start:Size, private end:Size){}`);
  emit("next",`fn next(&mut self) -> Option<Self::Item> {
      if self.start >= self.end {
        return None;
      }
      let @end_of_chunk = match self.init_mask.blocks {
        InitMaskBlocks::Lazy { .. } => {
          self.end
        }
        InitMaskBlocks::Materialized(ref @blocks) => {
          let @end_of_chunk =
            @blocks.find_bit(self.start, self.end, !self.is_init).unwrap_or(self.end);
          @end_of_chunk
        }
      };
      let @range = self.start..end_of_chunk;
      let @ret =
        Some(if self.is_init { InitChunk::Init(@range) } else { InitChunk::Uninit(@range) });
      self.is_init = !self.is_init;
      self.start = @end_of_chunk;
      @ret
    }`,` next():Option<InitChunk>{let self=this;
    if(self.start.bytes()>=self.end.bytes()){
        return None;
    }
    let @blocks=self.init_mask.blocks.blocks;
    let @end_of_chunk=@blocks===null?
        self.end:
        @blocks.find_bit(self.start,self.end,!self.is_init)??self.end;
    let @range=new Range(self.start,@end_of_chunk);
    let @ret=Some(self.is_init?InitChunk.Init(@range):InitChunk.Uninit(@range));
    self.is_init=!self.is_init;
    self.start=@end_of_chunk;
    return @ret
 }`);
  source.push("}");
  out.push(` count(){let n=0;while(this.next()!==None)n++;return n}
}`);
  const ts=out.join("\n")+"\n";
  checkSimilarity(mask.id+"::InitMask",source.join("\n"),ts);
  ctx.provide(mask,"mask",ts);
  return {path,ranges};
}

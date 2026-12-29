// Rust ABI rules that recursively classify fixed-size lanes. The private
// ordered enum never leaves the classifier and is never cast to an integer.
// Its five codes are shifted by one to keep zero free for Option::None.
// Only the private unit error can be null, even for Result<(), E> (void).
import {bind,read,print,type Captures} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {contextAccessors} from "./payload-context";
import {resolve,members} from "./receiver-types";
import {implementations} from "./receiver-inputs";
import {ReceiverGraph,contract} from "./receiver-contract";
import {need} from "./traversal-model";

function dependencies(ctx:RecordIndex){
  const s=ctx.scope;
  const root=definition(s,"ComputeCallConv","trait","rustc_target::callconv");
  const layout=definition(s,"TyAndLayout","struct","rustc_abi::layout::ty");
  const abi=definition(s,"Size","struct","rustc_abi");
  for(const id of ["ArgAbi","CastTarget"])definition(s,id,"struct",root.id);
  definition(s,"TyAbiInterface","trait",layout.id);
  for(const id of ["BackendRepr","Primitive","Variants","Float"])definition(s,id,"enum",abi.id);
  definition(s,"HasDataLayout","trait",abi.id);
  definition(s,"Reg","struct",abi.id+"::callconv::reg");
  definition(s,"RegKind","enum",abi.id+"::callconv::reg");
  definition(s,"CanonAbi","enum",abi.id+"::canon_abi");
  const target=definition(s,"HasTargetSpec","trait","rustc_target::spec");
  for(const k of ["Ok","Err","Some","None","Option","Result","panic","unreachable","Copy","Clone","assert_eq","Ord"])
    need(s.prelude(k),"shadowed ABI prelude "+k);
  signature(target,"pub is_like_darwin:bool=false,");
  // Transparent receiver forwarding and match. Scalar::is_bool stays a
  // real method and must never run for any other representation.
  signature(layout,"pub fn for_variant<C>(self,cx:&C,variant_index:VariantIdx)->Self where Ty:TyAbiInterface<'a,C>,{Ty::ty_and_layout_for_variant(self,cx,variant_index)}");
  const kind=abi.find(["BackendRepr"])!;
  const bools=[...implementations(kind)].flatMap(({row,open,trait})=>trait.length?[]:[...members(row,open)])
    .filter(d=>d.row[d.start+1]==="is_bool");
  need(bools.length===1&&bools[0].vis==="pub","representation bool predicate");
  read(bools[0].row.slice(bools[0].start),"fn is_bool(&self)->bool{matches!(*self,BackendRepr::Scalar(@s)if @s.is_bool())}");

  const key=layout.find(["VariantIdx"]);
  need(key?.indexType&&key.indexMax&&key.owner.id==="rustc_abi::layout","variant index");
  const limit=Number(key.indexMax.replaceAll("_",""));
  need(Number.isInteger(limit)&&limit>0&&limit<=4294967295,"variant index maximum");
  const vec=definition(abi,"IndexVec","struct","rustc_index::vec");
  const index=definition(vec,"IndexSlice","struct","rustc_index::slice");
  signature(vec,"type Target=IndexSlice<I,T>;");
  signature(vec,"pub fn as_slice(&self)->&IndexSlice<I,T>{IndexSlice::from_raw(&self.raw)}");
  signature(vec,"fn deref(&self)->&Self::Target{self.as_slice()}");
  signature(index,"pub fn indices(&self,)->impl DoubleEndedIterator<Item=I>+ExactSizeIterator+Clone+'static{let _=I::new(self.len());(0..self.len()).map(|n|I::new(n))}");
  const graph=new ReceiverGraph(ctx,contract(s.find(["ComputeCallConv"])!));
  graph.accessors=contextAccessors(graph,new Map([["C",resolve(s,["HasTargetSpec"],new Map())]]));
  const plan=[...graph.sections.values()].map(p=>p.output().ts).join("\n");
  for(const text of ["offset_pair(a: Reg, offset_from_start: Size, b: Reg): CastTarget","public is_like_darwin: boolean",
    "ty_and_layout_for_variant","pass_indirectly_in_non_rustic_abis","pass_by_stack_offset",
    "extend_integer_width_to_without_assuming_extension","is_bool(this: Scalar)","is_x87_f80","complex_float"])
    need(plan.includes(text),"unverified ABI projection "+text);
  graph.publish();
  return limit;
}

function width(row:Row,base:Captures,pattern:string,n:string,max:number){
  const bound=read(row,pattern,base);
  const literal=bound[n];
  need(literal.length===1&&/^(?:0|[1-9][0-9]*)$/.test(literal[0])&&Number(literal[0])<=max,"register capacity");
  return bound;
}
export function eightbyteMachine(tokens:Row,open:(()=>RecordIndex)|undefined){
  if(!open||!["ComputeCallConv","array_windows","take_while","BackendRepr","RegKind","enum"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,`use rustc_abi::{
  BackendRepr, CanonAbi, Float, HasDataLayout, Primitive, Reg, RegKind, Size, TyAbiInterface,
  TyAndLayout, Variants,
};
use crate::callconv::{ArgAbi, CastTarget, ComputeCallConv};
use crate::spec::HasTargetSpec;`))return;
  need(items.length===13,"recursive register classification items");
  const limit=dependencies(open());
  const output:string[]=[];
  let env:Captures={};
  const emit=(i:number,pattern:string,code:string)=>{
    env=read(items[i].body,pattern,env);
    output.push(print(env,code));
  };
  emit(0,`#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum @Class {
  Int,
  Sse,
  SseUp,
  X87,
  X87Up,
}`,
`enum @Class{
  Int=1,Sse,SseUp,X87,X87Up,
}`);
  emit(1,`impl @Class {
  fn @upper_half(self) -> @Class {
    match self {
      @Class::Sse | @Class::SseUp => @Class::SseUp,
      @Class::X87 | @Class::X87Up => @Class::X87Up,
      @Class::Int => @Class::Int,
    }
  }
  fn @merge(self, other: Self) -> Result<Self, @Memory> {
    match (self, other) {
      (@Class::X87 | @Class::X87Up, @Class::Sse | @Class::SseUp) => Err(@Memory),
      (@Class::Sse | @Class::SseUp, @Class::X87 | @Class::X87Up) => Err(@Memory),
      _ => Ok(Ord::min(self, other)),
    }
  }
}`,
`function @upper_half(self:@Class):@Class{
    switch(self){
        case @Class.Sse:case @Class.SseUp:return @Class.SseUp
        case @Class.X87:case @Class.X87Up:return @Class.X87Up
        case @Class.Int:return @Class.Int
    }
}
function @merge(self:@Class,other:@Class):Result<@Class,@Memory>{
    if((self==@Class.X87||self==@Class.X87Up)&&(other==@Class.Sse||other==@Class.SseUp))return Err(@Memory)
    if((self==@Class.Sse||self==@Class.SseUp)&&(other==@Class.X87||other==@Class.X87Up))return Err(@Memory)
    return Ok(Math.min(self,other))
}`);
  emit(2,`#[derive(Clone, Copy, Debug)]
struct @Memory;`,
`type @Memory=null
const @Memory=null`);
  env=width(items[3].body,env,`const @LARGEST_VECTOR_SIZE: usize = @@width;`,"width",2048);
  need(Number(env.width[0])>=128&&Number(env.width[0])%64===0,"whole eightbytes");
  output.push(print(env,`const @LARGEST_VECTOR_SIZE:usize=${env.width[0]}`));
  emit(4,`const @MAX_EIGHTBYTES: usize = @LARGEST_VECTOR_SIZE / 64;`,
`const @MAX_EIGHTBYTES:usize=@LARGEST_VECTOR_SIZE/64`);
  env=read(items[5].body,`fn @classify_arg<'@lt, @Ty, @C>(
  @cx: &@C,
  @arg: &ArgAbi<'@lt, @Ty>,
) -> Result<[Option<@Class>; @MAX_EIGHTBYTES], @Memory>
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout,
{
  fn @classify<'@lt, @Ty, @C>(
    @cx: &@C,
    layout: TyAndLayout<'@lt, @Ty>,
    @cls: &mut [Option<@Class>],
    @off: Size,
  ) -> Result<(), @Memory>
  where
    @Ty: TyAbiInterface<'@lt, @C> + Copy,
    @C: HasDataLayout,
  {
      @@@steps
    }
  let n = @arg.layout.size.bytes().div_ceil(8) as usize;
  if n > @MAX_EIGHTBYTES {
    return Err(@Memory);
  }
  let mut @cls = [None; @MAX_EIGHTBYTES];
  @classify(@cx, @arg.layout, &mut @cls, Size::ZERO)?;
  if n > 2 {
    if @cls[0] != Some(@Class::Sse) {
      return Err(@Memory);
    }
    if @cls[1..n].iter().any(|&c| c != Some(@Class::SseUp)) {
      return Err(@Memory);
    }
  } else {
    let mut i = 0;
    while i < n {
      if @cls[i] == Some(@Class::SseUp) {
        @cls[i] = Some(@Class::Sse);
      } else if @cls[i] == Some(@Class::Sse) {
        i += 1;
        while i != n && @cls[i] == Some(@Class::SseUp) {
          i += 1;
        }
      } else {
        i += 1;
      }
    }
  }
  if let [Some(@Class::X87Up), ..] = @cls {
    return Err(@Memory);
  }
  for [@prev, @curr] in @cls[..n].array_windows() {
    if *@curr == Some(@Class::X87Up) && *@prev != Some(@Class::X87) {
      return Err(@Memory);
    }
  }
  Ok(@cls)
}`,env);
  env=read(env.steps,`    if !@off.is_aligned(layout.align) {
      if !layout.is_zst() {
        return Err(@Memory);
      }
      return Ok(());
    }
    let mut c = match layout.backend_repr {
      BackendRepr::Scalar(@scalar) => match @scalar.primitive() {
        Primitive::Bool | Primitive::Int(..) | Primitive::Pointer(_) => @Class::Int,
        Primitive::Float(Float::X87F80) => @Class::X87,
        Primitive::Float(_) => @Class::Sse,
      },
      BackendRepr::SimdVector { .. } => @Class::Sse,
      BackendRepr::SimdScalableVector { .. } => panic!("scalable vectors are unsupported"),
      BackendRepr::ScalarPair { .. } | BackendRepr::Memory { .. } => {
        for i in 0..layout.fields.count() {
          let @field_off = @off + layout.fields.offset(i);
          @classify(@cx, layout.field(@cx, i), @cls, @field_off)?;
        }
        match &layout.variants {
          Variants::Single { .. } | Variants::Empty => {}
          Variants::Multiple { variants, .. } => {
            for @variant_idx in variants.indices() {
              @classify(@cx, layout.for_variant(@cx, @variant_idx), @cls, @off)?;
            }
          }
        }
        return Ok(());
      }
    };
    let @first = (@off.bytes() / 8) as usize;
    let @last = ((@off.bytes() + layout.size.bytes() - 1) / 8) as usize;
    for @cls in &mut @cls[@first..=@last] {
      *@cls = match @cls {
        Some(@old) => Some(@Class::@merge(*@old, c)?),
        None => Some(c),
      };
      c = c.@upper_half();
    }
    Ok(())`,env);
  output.push(print(env,`function @classify_arg<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout>(
    @cx:@C,@arg:ArgAbi<$@lt,@Ty>
):Result<Options<@Class>,@Memory>{
    function @classify<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout>(
        @cx:@C,
        layout:TyAndLayout<$@lt,@Ty>,
        @cls:Options<@Class>,
        @off:Size,
    ):Result<void,@Memory>{
        if(!@off.is_aligned(layout.align)){
            if(!layout.is_zst()){
                return Err(@Memory)
            }
            return Ok(undefined)
        }
        let c:@Class
        const repr=layout.backend_repr
        switch(repr.tag){
            case BackendRepr.Scalar:{
                const @scalar=repr.data,[primitive,float]=@scalar.primitive()
                switch(primitive){
                    case "Bool":case "Int":case "Pointer":c=@Class.Int;break
                    case "Float":c=float===Float.X87F80?@Class.X87:@Class.Sse;break
                }
                break
            }
            case BackendRepr.SimdVector:c=@Class.Sse;break
            case BackendRepr.SimdScalableVector:return panic("scalable vectors are unsupported")
            case BackendRepr.ScalarPair:case BackendRepr.Memory:{
                for(let i=0,end=layout.fields.count();i<end;i++){
                    let @field_off=@off.add(layout.fields.offset(i))
                    let r=@classify(@cx,layout.field(@cx,i),@cls,@field_off)
                    if(r===@Memory)return r
                }
                switch(layout.variants.kind){
                    case Variants.Single:case Variants.Empty:break
                    case Variants.Multiple:{
                        let {variants}=layout.variants
                        for(let @variant_idx of indices(variants,${limit})){
                            let r=@classify(@cx,layout.ty.ty_and_layout_for_variant(layout,@cx,@variant_idx),@cls,@off)
                            if(r===@Memory)return r
                        }
                    }
                }
                return Ok(undefined)
            }
        }
        let @first=Number(@off.bytes()/8n)
        let @last=Number((@off.bytes()+layout.size.bytes()-1n)/8n)
        if(@last>=@cls.length)throw RangeError()
        for(let i=@first;i<=@last;i++){
            let @old=@cls[i]
            if(@old!=0){
                let r=@merge(@old,c)
                if(r===@Memory)return r
                @cls[i]=Some(r)
            }else @cls[i]=Some(c)
            c=@upper_half(c)
        }
        return Ok(undefined)
    }
    let n=Number(u64.div_ceil(@arg.layout.size.bytes(),8n))
    if(n>@MAX_EIGHTBYTES){
        return Err(@Memory)
    }
    let @cls=Options<@Class>(@MAX_EIGHTBYTES)
    let r=@classify(@cx,@arg.layout,@cls,Size.ZERO)
    if(r===@Memory)return @Memory
    if(n>2){
        if(@cls[0]!=Some(@Class.Sse)){
            return Err(@Memory)
        }
        if(slice(@cls,1,n).iter().any(c=>c!=Some(@Class.SseUp))){
            return Err(@Memory)
        }
    }else{
        let i=0
        while(i<n){
            if(@cls[i]==Some(@Class.SseUp)){
                @cls[i]=Some(@Class.Sse)
            }else if(@cls[i]==Some(@Class.Sse)){
                i+=1
                while(i!=n&&@cls[i]==Some(@Class.SseUp)){
                    i+=1
                }
            }else{
                i+=1
            }
        }
    }
    if(@cls[0]==Some(@Class.X87Up)){
        return Err(@Memory)
    }
    for(let [@prev,@curr] of slice(@cls,0,n).array_windows()){
        if(@curr==Some(@Class.X87Up)&&@prev!=Some(@Class.X87)){
            return Err(@Memory)
        }
    }
    return Ok(@cls)
}`));
  emit(6,`fn @reg_component(@cls: &[Option<@Class>], i: &mut usize, size: Size) -> Option<Reg> {
  let Some(Some(class)) = @cls.get(*i) else {
    return None;
  };
  match class {
    @Class::Int => {
      *i += 1;
      Some(if size.bytes() < 8 { Reg { kind: RegKind::Integer, size } } else { Reg::i64() })
    }
    @Class::Sse => {
      let @vec_len =
        1 + @cls[*i + 1..].iter().take_while(|&&c| c == Some(@Class::SseUp)).count();
      *i += @vec_len;
      Some(if @vec_len == 1 {
        match size.bytes() {
          4 => Reg::f32(),
          _ => Reg::f64(),
        }
      } else {
        Reg::opaque_vector(Size::from_bytes(8) * (@vec_len as u64))
      })
    }
    @Class::X87 => {
      let @consumed =
        1 + @cls[*i + 1..].iter().take_while(|&&c| c == Some(@Class::X87Up)).count();
      assert_eq!(@consumed, 2);
      *i += @consumed;
      Some(Reg::x87_f80())
    }
    c => unreachable!("reg_component: unhandled class {:?}", c),
  }
}`,
`function @reg_component(@cls:Options<@Class>,i:{v:usize},size:Size):Option<Reg>{
    let class_=@cls[i.v]
    if(!class_)return None
    switch(class_){
        case @Class.Int:{
            i.v+=1
            return Some(size.bytes()<8n?{kind:RegKind.Integer,size}:Reg.i64())
        }
        case @Class.Sse:{
            let @vec_len=1+slice(@cls,i.v+1).iter().take_while(c=>c==Some(@Class.SseUp)).count()
            i.v+=@vec_len
            return Some(@vec_len==1
                ?size.bytes()==4n?Reg.f32():Reg.f64()
                :Reg.opaque_vector(Size.from_bytes(8n).mul(BigInt(@vec_len))))
        }
        case @Class.X87:{
            let @consumed=1+slice(@cls,i.v+1).iter().take_while(c=>c==Some(@Class.X87Up)).count()
            assert_eq(@consumed,2)
            i.v+=@consumed
            return Some(Reg.x87_f80())
        }
        default:return panic("reg_component: unhandled class "+(class_==@Class.X87Up?"X87Up":"SseUp"))
    }
}`);
  emit(7,`fn @cast_target(@cls: &[Option<@Class>], size: Size) -> CastTarget {
  let mut i = 0;
  let @lo = @reg_component(@cls, &mut i, size).unwrap();
  let offset = Size::from_bytes(8) * (i as u64);
  let mut @target = CastTarget::from(@lo);
  if size > offset {
    if let Some(@hi) = @reg_component(@cls, &mut i, size - offset) {
      @target = CastTarget::pair(@lo, @hi);
    }
  }
  assert_eq!(@reg_component(@cls, &mut i, Size::ZERO), None);
  @target
}`,
`function @cast_target(@cls:Options<@Class>,size:Size):CastTarget{
    let i={v:0}
    let @lo=@reg_component(@cls,i,size)
    if(!@lo)throw Error()
    let offset=Size.from_bytes(8n).mul(BigInt(i.v))
    let @target=CastTarget.fromReg(@lo)
    if(size.bytes()>offset.bytes()){
        let @hi=@reg_component(@cls,i,size.sub(offset))
        if(@hi)@target=CastTarget.pair(@lo,@hi)
    }
    assert_eq(@reg_component(@cls,i,Size.ZERO),None)
    return @target
}`);
  env=width(items[8].body,env,`const @MAX_INT_REGS: usize = @@gprs;`,"gprs",64);
  output.push(print(env,`const @MAX_INT_REGS:usize=${env.gprs[0]}`));
  env=width(items[9].body,env,`const @MAX_SSE_REGS: usize = @@sse;`,"sse",64);
  output.push(print(env,`const @MAX_SSE_REGS:usize=${env.sse[0]}`));
  emit(10,`pub(crate) struct @X86_64CallConv {
  @int_regs: usize,
  @sse_regs: usize,
}`,
`export class @X86_64CallConv<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec> extends ComputeCallConv<$@lt,@Ty,@C>{
    @int_regs:usize=@MAX_INT_REGS
    @sse_regs:usize=@MAX_SSE_REGS`);
  emit(11,`impl @X86_64CallConv {
  fn @x86_64_arg_or_ret<'@lt, @Ty, @C>(&mut self, @cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>, @is_arg: bool)
  where
    @Ty: TyAbiInterface<'@lt, @C> + Copy,
    @C: HasDataLayout + HasTargetSpec,
  {
    if !@arg.layout.is_sized() {
      return;
    }
    if @is_arg && @arg.layout.pass_indirectly_in_non_rustic_abis(@cx) {
      self.@int_regs = self.@int_regs.saturating_sub(1);
      @arg.make_indirect();
      return;
    }
    if @is_arg && @arg.layout.is_x87_f80(@cx) {
      @arg.cast_to(Reg::x87_f80());
      return;
    }
    if !@is_arg && @arg.layout.complex_float(@cx) == Some(Float::X87F80) {
      let offset = Size::from_bytes(@arg.layout.size.bytes() / 2);
      @arg.cast_to(CastTarget::offset_pair(Reg::x87_f80(), offset, Reg::x87_f80()));
      return;
    }
    let mut @cls_or_mem = @classify_arg(@cx, @arg);
    if @is_arg && let Ok(@cls) = @cls_or_mem {
      if @cls.contains(&Some(@Class::X87)) {
        std::assert_matches!(@cls, [Some(@Class::X87), Some(@Class::X87Up), ..]);
        @cls_or_mem = Err(@Memory);
      } else {
        let mut @needed_int = 0;
        let mut @needed_sse = 0;
        for c in @cls {
          match c {
            Some(@Class::Int) => @needed_int += 1,
            Some(@Class::Sse) => @needed_sse += 1,
            _ => {}
          }
        }
        match (self.@int_regs.checked_sub(@needed_int), self.@sse_regs.checked_sub(@needed_sse))
        {
          (Some(@left_int), Some(@left_sse)) => {
            self.@int_regs = @left_int;
            self.@sse_regs = @left_sse;
          }
          _ => {
            if @arg.layout.is_aggregate() {
              @cls_or_mem = Err(@Memory);
            }
          }
        }
      }
    }
    match @cls_or_mem {
      Err(@Memory) => {
        if @is_arg {
          @arg.pass_by_stack_offset(None);
        } else {
          @arg.make_indirect();
          assert_eq!(self.@int_regs, @MAX_INT_REGS);
          self.@int_regs -= 1;
        }
      }
      Ok(ref @cls) => {
        if @arg.layout.is_aggregate() {
          let size = @arg.layout.size;
          @arg.cast_to(@cast_target(@cls, size));
        } else if @cx.target_spec().is_like_darwin {
          @arg.extend_integer_width_to(32);
        } else if @is_arg {
          @arg.extend_integer_width_to_without_assuming_extension(32);
        } else if @arg.layout.backend_repr.is_bool() {
          @arg.extend_integer_width_to(8);
        }
      }
    }
  }
}`,
`    @x86_64_arg_or_ret(@cx:@C,@arg:ArgAbi<$@lt,@Ty>,@is_arg:bool){
        const self=this
        if(!@arg.layout.is_sized()){
            return
        }
        if(@is_arg&&@arg.layout.pass_indirectly_in_non_rustic_abis(@cx)){
            self.@int_regs=usize.saturating_sub(self.@int_regs,1)
            @arg.make_indirect()
            return
        }
        if(@is_arg&&@arg.layout.is_x87_f80(@cx)){
            @arg.cast_to(Reg.x87_f80())
            return
        }
        if(!@is_arg&&@arg.layout.complex_float(@cx)==Some(Float.X87F80)){
            let offset=Size.from_bytes(@arg.layout.size.bytes()/2n)
            @arg.cast_to(CastTarget.offset_pair(Reg.x87_f80(),offset,Reg.x87_f80()))
            return
        }
        let @cls_or_mem=@classify_arg(@cx,@arg)
        if(@is_arg&&@cls_or_mem!=@Memory){
            let @cls=@cls_or_mem
            if(@cls.includes(Some(@Class.X87))){
                assert(@cls[0]==Some(@Class.X87)&&@cls[1]==Some(@Class.X87Up))
                @cls_or_mem=Err(@Memory)
            }else{
                let @needed_int=0
                let @needed_sse=0
                for(let c of [...cls]){
                    switch(c){
                        case @Class.Int:@needed_int+=1;break
                        case @Class.Sse:@needed_sse+=1;break
                    }
                }
                let @left_int=self.@int_regs-@needed_int,@left_sse=self.@sse_regs-@needed_sse
                if(@left_int>=0&&@left_sse>=0){
                    self.@int_regs=@left_int
                    self.@sse_regs=@left_sse
                }else{
                    if(@arg.layout.is_aggregate()){
                        @cls_or_mem=Err(@Memory)
                    }
                }
            }
        }
        if(@cls_or_mem==@Memory){
            if(@is_arg){
                @arg.pass_by_stack_offset(None)
            }else{
                @arg.make_indirect()
                assert_eq(self.@int_regs,@MAX_INT_REGS)
                self.@int_regs-=1
            }
        }else{
            let @cls=@cls_or_mem
            if(@arg.layout.is_aggregate()){
                let size=@arg.layout.size
                @arg.cast_to(@cast_target(@cls,size))
            }else if(@cx.target_spec().options.is_like_darwin){
                @arg.extend_integer_width_to(32n)
            }else if(@is_arg){
                @arg.extend_integer_width_to_without_assuming_extension(32n)
            }else if(@arg.layout.backend_repr.tag==BackendRepr.Scalar&&@arg.layout.backend_repr.data.is_bool()){
                @arg.extend_integer_width_to(8n)
            }
        }
    }`);
  emit(12,`impl<'@lt, @Ty, @C> ComputeCallConv<'@lt, @Ty, @C> for @X86_64CallConv
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout + HasTargetSpec,
{
  fn new(@_cx: &@C, @_conv: CanonAbi, @_c_variadic: bool) -> Self {
    Self { @int_regs: @MAX_INT_REGS, @sse_regs: @MAX_SSE_REGS }
  }
  fn compute_ret_abi(&mut self, @cx: &@C, @ret: &mut ArgAbi<'@lt, @Ty>) {
    self.@x86_64_arg_or_ret(@cx, @ret, false);
  }
  fn compute_arg_abi(&mut self, @cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>, @_is_vararg: bool) {
    self.@x86_64_arg_or_ret(@cx, @arg, true);
  }
}`,
`    static new<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec>(@_cx:@C,@_conv:CanonAbi,@_c_variadic:bool){
        return new @X86_64CallConv<$@lt,@Ty,@C>()
    }
    compute_ret_abi(@cx:@C,@ret:ArgAbi<$@lt,@Ty>){
        this.@x86_64_arg_or_ret(@cx,@ret,false)
    }
    compute_arg_abi(@cx:@C,@arg:ArgAbi<$@lt,@Ty>,@_is_vararg:bool){
        this.@x86_64_arg_or_ret(@cx,@arg,true)
    }
}`);

  distinct([...Object.entries(env).filter(([k])=>!["width","gprs","sse","steps"].includes(k)).map(([,v])=>v[0]),
    "r","n","end","i","c","primitive","float","variants","layout","self","other","repr","class_","size","offset","v","Number",
    "Math","Error","RangeError","BigInt","assert","assert_eq","indices","slice","Options","Option","Some","None","Ok","Err","Result",
    "usize","bool","panic","u64","Reg","BackendRepr","CanonAbi","Float","HasDataLayout","Primitive","RegKind","Size","TyAbiInterface","TyAndLayout","Variants","ArgAbi","CastTarget","ComputeCallConv","HasTargetSpec"]);
  return [...header,`import {BackendRepr,CanonAbi,Float,HasDataLayout,Primitive,Reg,RegKind,Size,TyAbiInterface,TyAndLayout,Variants} from "@/rustc_abi"
import {ArgAbi,CastTarget,ComputeCallConv} from "."
import {HasTargetSpec} from "@/rustc_target/spec"
import {slice,indices,Options,Option,None,Some,u64,usize,bool,Result,Err,Ok,panic,assert,assert_eq} from "@rc2ts/compat/niche";`,"",
    ...items.flatMap((item,i)=>[...item.docs,...item.comments,output[i],""]),...footer].join("\n").trimEnd()+"\n";
}

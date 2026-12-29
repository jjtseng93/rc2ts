// Floating point, aggregate and in-register ABI policies. Keep the shared
// policy in its actual sibling module, including the stack cast helper.
import {bind,read,print,type Captures} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {contextAccessors} from "./payload-context";
import {resolve} from "./receiver-types";
import {ReceiverGraph,contract} from "./receiver-contract";
import {variants} from "./record-fields";
import {need} from "./traversal-model";

function dependencies(ctx:RecordIndex,small:boolean){
  const s=ctx.scope;
  const root=definition(s,"ComputeCallConv","trait","rustc_target::callconv");
  const layout=definition(s,"TyAbiInterface","trait","rustc_abi::layout::ty");
  const abi=definition(s,"Align","struct","rustc_abi");
  definition(s,"ArgAbi","struct",root.id);
  definition(s,"HasDataLayout","trait",abi.id);
  for(const id of ["BackendRepr","Primitive","Float"])definition(s,id,"enum",abi.id);
  definition(s,"Reg","struct",abi.id+"::callconv::reg");
  definition(s,"RegKind","enum",abi.id+"::callconv::reg");
  const canon=definition(s,"CanonAbi","enum",abi.id+"::canon_abi");
  const spec=definition(s,"HasTargetSpec","trait","rustc_target::spec");
  definition(s,"RustcAbi","enum",spec.id);
  definition(s,"HasX86AbiOpt","trait",spec.id);
  const d=canon.source().items.get("CanonAbi")!;
  const list=variants(d.row.slice(d.start+3,-1));
  need(list.get("X86")?.tuple?.[0].join("")==="X86Call","calling convention payload");
  const tag=[...list.keys()].indexOf("X86");
  for(const id of ["assert","Option","None","Some","Clone","Copy","PartialEq","Box","panic","assert_eq","unreachable"])
    need(s.prelude(id),"shadowed ABI prelude "+id);
  let path="";
  if(small){
    const sibling=definition(s,"X86Options","struct",root.id+"::x86");
    definition(s,"Flavor","enum",sibling.id);
    definition(s,"X86InRegs","struct",sibling.id);
    need(s.find(["super","x86","pass_on_x87_floating_point_stack"])?.owner===sibling,"external stack cast helper");
    const module=ctx.load(sibling);
    need(module?.includes("export function pass_on_x87_floating_point_stack"),"untranslated stack cast helper");
    path=ctx.link(sibling);
  }else{
    definition(s,"TyAndLayout","struct",layout.id);
    definition(s,"X86Call","enum",canon.id);
    definition(s,"AddressSpace","struct",abi.id);
    for(const id of ["CastTarget","ArgAttributes","FnAbi"])definition(s,id,"struct",root.id);
    for(const id of ["IndirectMode","PassMode"])definition(s,id,"enum",root.id);
    need(/^(?:std|core)::num::(?:nonzero::)?NonZeroU32$/.test(s.find(["NonZeroU32"])?.external??""),"nonzero register count");
    signature(layout,"pub fn size(self)->Size{self.0.0.size}");
    signature(abi,"pub fn is_scalar(&self)->bool{matches!(*self,BackendRepr::Scalar(_))}");
    signature(abi,"pub fn size<C:HasDataLayout>(self,cx:&C)->Size{use Primitive::*;let dl=cx.data_layout();match self {Bool=>Size::from_bytes(1),Int(i,_)=>i.size(),Float(f)=>f.size(),Pointer(a)=>dl.pointer_size_in(a),}}");
  }
  const graph=new ReceiverGraph(ctx,contract(s.find(["ComputeCallConv"])!));
  graph.accessors=contextAccessors(graph,new Map([["C",resolve(s,["HasTargetSpec"],new Map())]]));
  graph.publish();
  const plan=[...graph.sections.values()].map(p=>p.output().ts).join("\n");
  for(const token of ["layout_is_noundef","ArgAttributes","ArgAttribute","pass_by_stack_offset",
    "is_x87_f80","complex_float","HasX86AbiOpt","non_zst_field_ignore_alignment"])
    need(plan.includes(token),"unverified ABI projection "+token);
  return {tag,path};
}
export function stackConvention(tokens:Row,open:(()=>RecordIndex)|undefined){
  if(!open||!["HasX86AbiOpt","ComputeCallConv","ArgAbi","fill_inregs"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  const small=bind(imports,`use rustc_abi::{
  Align, BackendRepr, CanonAbi, Float, HasDataLayout, Primitive, Reg, RegKind, TyAbiInterface,
};
use crate::callconv::x86::{Flavor, X86InRegs, X86Options};
use crate::callconv::{ArgAbi, ComputeCallConv};
use crate::spec::{HasTargetSpec, HasX86AbiOpt, RustcAbi};`);
  if(!small&&!bind(imports,`use std::num::NonZeroU32;
use rustc_abi::{
  AddressSpace, Align, BackendRepr, CanonAbi, Float, HasDataLayout, Primitive, Reg, RegKind,
  TyAndLayout, X86Call,
};
use crate::callconv::{
  ArgAbi, ArgAttribute, ArgAttributes, CastTarget, ComputeCallConv, FnAbi, IndirectMode,
  PassMode, TyAbiInterface,
};
use crate::spec::{HasTargetSpec, HasX86AbiOpt, RustcAbi};`))return;
  const {tag,path}=dependencies(open(),!!small);
  const output:string[]=[];
  let env:Captures={};
  function part(i:number,rs:string,ts=""){
    env=read(items[i].body,rs,env);
    output.push(print(env,ts));
  }
  let uses:string;
  if(small){
    need(items.length===2,"stack convention items");
    uses=`import {Align,BackendRepr,CanonAbi,Float,HasDataLayout,Primitive,Reg,RegKind,TyAbiInterface} from "@/rustc_abi"
import {Flavor,X86InRegs,X86Options,pass_on_x87_floating_point_stack} from "${path}"
import {ArgAbi,ComputeCallConv} from "."
import {HasTargetSpec,HasX86AbiOpt,RustcAbi} from "@/rustc_target/spec"
import {bool,u32,Some,None,assert,unwrap,matchesTuple} from "@rc2ts/compat"`;
    part(0,`pub(crate) struct @X86Win32CallConv {
  opts: X86Options,
  remaining_xmm_registers: u32,
  inregs: X86InRegs,
}`);
    part(1,`impl<'@lt, @Ty, @C> ComputeCallConv<'@lt, @Ty, @C> for @X86Win32CallConv
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout + HasTargetSpec + HasX86AbiOpt,
{
  fn new(@cx: &@C, @conv: CanonAbi, @c_variadic: bool) -> Self {
    let opts = X86Options::new(@cx, @conv);
    let remaining_xmm_registers = match opts.flavor {
      Flavor::General { regparam: Some(_) } => 0,
      Flavor::General { regparam: None } | Flavor::Fastcall => 3,
      Flavor::Vectorcall => 6,
    };
    @X86Win32CallConv { opts, remaining_xmm_registers, inregs: X86InRegs::new(opts, @c_variadic) }
  }
  fn compute_ret_abi(&mut self, @cx: &@C, @ret: &mut ArgAbi<'@lt, @Ty>) {
    if @ret.layout.is_aggregate() && @ret.layout.is_sized() {
      let t = @cx.target_spec();
      if let Some(Float::F16) = @ret.layout.complex_float(@cx) {
        let kind = RegKind::Vector { hint_vector_elem: Primitive::Float(Float::F16) };
        @ret.cast_to(Reg { kind, size: @ret.layout.size });
      } else if t.abi_return_struct_as_int || self.opts.reg_struct_return {
        match @ret.layout.size.bytes() {
          1 => @ret.cast_to(Reg::i8()),
          2 => @ret.cast_to(Reg::i16()),
          4 => @ret.cast_to(Reg::i32()),
          8 => @ret.cast_to(Reg::i64()),
          _ => @ret.make_indirect(),
        }
      } else {
        @ret.make_indirect();
      }
    } else if @cx.target_spec().rustc_abi != Some(RustcAbi::Softfloat)
      && self.opts.flavor != Flavor::Vectorcall
      && let BackendRepr::Scalar(@scalar) = @ret.layout.backend_repr
      && matches!(@scalar.primitive(), Primitive::Float(Float::F32 | Float::F64))
    {
      super::x86::pass_on_x87_floating_point_stack(@cx, @ret);
    } else {
      @ret.extend_integer_width_to(32);
    }
  }
  fn compute_arg_abi(&mut self, @cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>, @_is_vararg: bool) {
    if !@arg.layout.is_sized() {
      return;
    }
    if @arg.layout.pass_indirectly_in_non_rustic_abis(@cx) {
      @arg.make_indirect();
      self.inregs.fill_inregs(@cx, @arg);
      return;
    }
    let @align_4 = Align::from_bytes(4).unwrap();
    if @arg.layout.is_adt()
      && let Some(max_repr_align) = @arg.layout.max_repr_align
      && max_repr_align > @align_4
    {
      assert!(
        @arg.layout.align >= max_repr_align,
        "abi alignment {:?} less than requested alignment {max_repr_align:?}",
        @arg.layout.align,
      );
      @arg.make_indirect();
    } else if @arg.layout.is_aggregate() {
      let @byval_align = @align_4;
      @arg.pass_by_stack_offset(Some(@byval_align));
    } else if self.opts.flavor == Flavor::Vectorcall
      && let BackendRepr::Scalar(@scalar) = @arg.layout.backend_repr
      && let Primitive::Float(Float::F32 | Float::F64) = @scalar.primitive()
    {
      self.remaining_xmm_registers = self.remaining_xmm_registers.saturating_sub(1);
    } else if let BackendRepr::SimdVector { .. } = @arg.layout.backend_repr {
      if let Some(remaining) = self.remaining_xmm_registers.checked_sub(1) {
        self.remaining_xmm_registers = remaining;
      } else {
        @arg.make_indirect();
      }
    } else {
      @arg.extend_integer_width_to_without_assuming_extension(32);
    }
    self.inregs.fill_inregs(@cx, @arg);
  }
}`,`export class @X86Win32CallConv<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec & HasX86AbiOpt> extends ComputeCallConv<$@lt,@Ty,@C>{
    constructor(public opts:X86Options,public remaining_xmm_registers:u32,public inregs:X86InRegs){super()}
    static new<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec & HasX86AbiOpt>(@cx:@C,@conv:CanonAbi,@c_variadic:bool){
        let opts=X86Options.new(@cx,@conv);
        let remaining_xmm_registers=opts.flavor===Flavor.Vectorcall?6:
            opts.flavor===Flavor.Fastcall||opts.flavor.regparam===None?3:0
        return new @X86Win32CallConv<$@lt,@Ty,@C>(opts,remaining_xmm_registers,X86InRegs.new(opts,@c_variadic))
    }
    compute_ret_abi(@cx:@C,@ret:ArgAbi<$@lt,@Ty>){
        const self=this
        if(@ret.layout.is_aggregate()&&@ret.layout.is_sized()){
            let t=@cx.target_spec().options;
            if(@ret.layout.complex_float(@cx)===Some(Float.F16)){
                let kind={Vector:{hint_vector_elem:Primitive.Float(Float.F16)}};
                @ret.cast_to({kind,size:@ret.layout.size});
            }else if(t.abi_return_struct_as_int||self.opts.reg_struct_return){
                switch(@ret.layout.size.bytes()){
                    case 1n:@ret.cast_to(Reg.i8());break
                    case 2n:@ret.cast_to(Reg.i16());break
                    case 4n:@ret.cast_to(Reg.i32());break
                    case 8n:@ret.cast_to(Reg.i64());break
                    default:@ret.make_indirect()
                }
            }else{
                @ret.make_indirect();
            }
        }else if(@cx.target_spec().options.rustc_abi!==Some(RustcAbi.Softfloat)
           &&self.opts.flavor!==Flavor.Vectorcall
           &&@ret.layout.backend_repr.tag===BackendRepr.Scalar
           &&matchesTuple(@ret.layout.backend_repr.data.primitive(),"Float",Float.F32,"Float",Float.F64)){
            pass_on_x87_floating_point_stack(@cx,@ret);
        }else{
            @ret.extend_integer_width_to(32n);
        }
    }
    compute_arg_abi(@cx:@C,@arg:ArgAbi<$@lt,@Ty>,@_is_vararg:bool){
        const self=this
        if(!@arg.layout.is_sized()){
            return;
        }
        if(@arg.layout.pass_indirectly_in_non_rustic_abis(@cx)){
            @arg.make_indirect();
            self.inregs.fill_inregs(@cx,@arg);
            return;
        }
        let @align_4=unwrap(Align.from_bytes(4n));
        let max_repr_align=@arg.layout.max_repr_align;
        if(@arg.layout.is_adt()&&max_repr_align!==None&&max_repr_align.bytes()>@align_4.bytes()){
            assert(@arg.layout.align.bytes()>=max_repr_align.bytes(),
                "abi alignment {:?} less than requested alignment {:?}",@arg.layout.align,max_repr_align);
            @arg.make_indirect();
        }else if(@arg.layout.is_aggregate()){
            let @byval_align=@align_4;
            @arg.pass_by_stack_offset(Some(@byval_align));
        }else if(self.opts.flavor===Flavor.Vectorcall
           &&@arg.layout.backend_repr.tag===BackendRepr.Scalar
           &&matchesTuple(@arg.layout.backend_repr.data.primitive(),"Float",Float.F32,"Float",Float.F64)){
            self.remaining_xmm_registers=Math.max(0,self.remaining_xmm_registers-1);
        }else if(@arg.layout.backend_repr.tag===BackendRepr.SimdVector){
            let remaining=self.remaining_xmm_registers-1;
            if(remaining>=0){
                self.remaining_xmm_registers=remaining;
            }else{
                @arg.make_indirect();
            }
        }else{
            @arg.extend_integer_width_to_without_assuming_extension(32n);
        }
        self.inregs.fill_inregs(@cx,@arg);
    }
}`);
  }else{
    need(items.length===12,"stack convention items");
    uses=`import {NonZeroU32,bool,u64,panic,matchesTuple,hasTag,Some,None,Option,Variant,unwrap,unwrapOption,unreachable,Box,assert_eq} from "@rc2ts/compat"
import {AddressSpace,Align,BackendRepr,CanonAbi,Float,HasDataLayout,Primitive,Reg,RegKind,TyAndLayout,X86Call,TyAbiInterface,Float_size} from "@/rustc_abi"
import {ArgAbi,ArgAttribute,ArgAttributes,CastTarget,ComputeCallConv,FnAbi,IndirectMode,PassMode,layout_is_noundef} from "."
import {HasTargetSpec,HasX86AbiOpt,RustcAbi} from "@/rustc_target/spec"
import {non_zst_field_ignore_alignment} from "@/rustc_abi/layout/ty"`;
    part(0,`fn @is_single_fp_element<'@lt, @Ty, @C>(mut @layout: TyAndLayout<'@lt, @Ty>, @cx: &@C) -> bool
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout,
{
  let @outer_size = @layout.layout.size();
  loop {
    @layout = @layout.peel_transparent_wrappers_from_non_1zst(@cx);
    return match @layout.backend_repr {
      BackendRepr::Scalar(@scalar) => match @scalar.primitive() {
        Primitive::Float(@float) => @float.size() == @outer_size,
        Primitive::Bool | Primitive::Int(_, _) | Primitive::Pointer(_) => false,
      },
      BackendRepr::Memory { .. } => {
        if let Some((@_idx, @field)) = @layout.non_zst_field_ignore_alignment(@cx) {
          @layout = @field;
          continue;
        } else {
          false
        }
      }
      _ => false,
    };
  }
}`,`function @is_single_fp_element<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout>(@layout:TyAndLayout<$@lt,@Ty>,@cx:@C):bool{
    let @outer_size=@layout.layout.size;
    for(;;){
        @layout=@layout.peel_transparent_wrappers_from_non_1zst(@cx);
        switch(@layout.backend_repr.tag){
            case BackendRepr.Scalar:{
                const [kind,@float]=@layout.backend_repr.data.primitive()
                switch(kind){
                    case "Float":return Float_size(@float).bytes()===@outer_size.bytes()
                    case "Bool":case "Int":case "Pointer":return false
                }
            }
            case BackendRepr.Memory:{
                let pair=non_zst_field_ignore_alignment(@layout,@cx)
                if(pair){
                    @layout=pair.second;
                    continue;
                }else{
                    return false
                }
            }
            default:return false
        }
    }
}`);
    part(1,`#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Flavor {
  General { regparam: Option<NonZeroU32> },
  Fastcall,
  Vectorcall,
}`,`export const Flavor={
    General:(v:{regparam:Option<NonZeroU32>})=>v,
    Fastcall:{regparam:None},
    Vectorcall:{regparam:None},
} as const
export type Flavor=Variant<typeof Flavor>`);
    part(2,`pub(crate) fn pass_on_x87_floating_point_stack<'@lt, @C, @Ty>(@cx: &@C, @arg_abi: &mut ArgAbi<'@lt, @Ty>)
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout,
{
  let mut cast: CastTarget = match @arg_abi.layout.size.bytes() {
    4 => Reg::f32().into(),
    8 => Reg::f64().into(),
    _ => unreachable!("arg must be the size of a \`f32\` or \`f64\`"),
  };
  cast.pass_via_x87_floating_point_stack = true;
  cast.attrs = if let PassMode::Direct(attrs) = @arg_abi.mode {
    attrs
  } else if super::layout_is_noundef(@arg_abi.layout, @cx) {
    ArgAttribute::NoUndef.into()
  } else {
    ArgAttributes::new()
  };
  @arg_abi.mode = PassMode::Cast { pad_i32_count: 0, cast: Box::new(cast) };
}`,`export function pass_on_x87_floating_point_stack<$@lt,@C extends HasDataLayout,@Ty extends TyAbiInterface<$@lt,@C,@Ty>>(@cx:@C,@arg_abi:ArgAbi<$@lt,@Ty>){
    let cast:CastTarget;
    switch(@arg_abi.layout.size.bytes()){
        case 4n:cast=CastTarget.fromReg(Reg.f32());break
        case 8n:cast=CastTarget.fromReg(Reg.f64());break
        default:return unreachable("arg must be the size of a \`f32\` or \`f64\`")
    }
    cast.pass_via_x87_floating_point_stack=true;
    const mode=@arg_abi.mode;cast.attrs=mode.PassMode===PassMode.Direct?mode.Direct:
        layout_is_noundef(@arg_abi.layout,@cx)?ArgAttributes.from(ArgAttribute.NoUndef):ArgAttributes.new();
    @arg_abi.mode={PassMode:PassMode.Cast,pad_i32_count:0,cast:Box.new(cast)};
}`);
    part(3,`#[derive(Clone, Copy)]
pub(crate) struct X86Options {
  pub flavor: Flavor,
  pub reg_struct_return: bool,
}`);
    part(4,`impl X86Options {
  pub(crate) fn new<@C: HasTargetSpec + HasX86AbiOpt>(@cx: &@C, @conv: CanonAbi) -> Self {
    let flavor = match @conv {
      CanonAbi::X86(X86Call::Fastcall) => Flavor::Fastcall,
      CanonAbi::X86(X86Call::Vectorcall) => Flavor::Vectorcall,
      CanonAbi::C | CanonAbi::X86(X86Call::Stdcall) => {
        let regparam = @cx.x86_abi_opt().regparm.and_then(NonZeroU32::new);
        Flavor::General { regparam }
      }
      _ => Flavor::General { regparam: None },
    };
    let reg_struct_return = @cx.x86_abi_opt().reg_struct_return;
    X86Options { flavor, reg_struct_return }
  }
}`,`export interface X86Options{flavor:Flavor,reg_struct_return:bool}
export const X86Options={new<@C extends HasTargetSpec & HasX86AbiOpt>(@cx:@C,@conv:CanonAbi){
        let flavor
        let call=typeof @conv==="object"&&@conv.tag==${tag}?@conv.v0:None
        if(call===X86Call.Fastcall){
            flavor=Flavor.Fastcall;
        }else if(call===X86Call.Vectorcall){
            flavor=Flavor.Vectorcall;
        }else if(@conv===CanonAbi.C||call===X86Call.Stdcall){
            let {regparm}=@cx.x86_abi_opt();
            let regparam=regparm===None?None:NonZeroU32.new(regparm)
            flavor=Flavor.General({regparam})
        }else{flavor=Flavor.General({regparam:None})}
        let reg_struct_return=@cx.x86_abi_opt().reg_struct_return;
        return { flavor,reg_struct_return }
    }
}`);
    part(5,`fn @classify_ret<'@lt, @Ty, @C>(@cx: &@C, opts: X86Options, @ret: &mut ArgAbi<'@lt, @Ty>)
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout + HasTargetSpec,
{
  if @ret.layout.is_x87_f80(@cx) {
    @ret.cast_to(Reg::x87_f80());
    return;
  }
  let @uses_x87_return = @cx.target_spec().rustc_abi != Some(RustcAbi::Softfloat)
    && opts.flavor != Flavor::Vectorcall;
  if @ret.layout.is_aggregate() && @ret.layout.is_sized() {
    let t = @cx.target_spec();
    if let Some(Float::F16) = @ret.layout.complex_float(@cx) {
      let kind = RegKind::Vector { hint_vector_elem: Primitive::Float(Float::F16) };
      @ret.cast_to(Reg { kind, size: @ret.layout.size });
    } else if t.abi_return_struct_as_int
      || opts.reg_struct_return
      || @ret.layout.is_complex_number(@cx)
    {
      if @is_single_fp_element(@ret.layout, @cx) {
        match @ret.layout.size.bytes() {
          2 => @ret.cast_to(Reg::f16()),
          4 | 8 if @uses_x87_return => pass_on_x87_floating_point_stack(@cx, @ret),
          4 => @ret.cast_to(Reg::f32()),
          8 => @ret.cast_to(Reg::f64()),
          _ => @ret.make_indirect(),
        }
      } else {
        match @ret.layout.size.bytes() {
          1 => @ret.cast_to(Reg::i8()),
          2 => @ret.cast_to(Reg::i16()),
          4 => @ret.cast_to(Reg::i32()),
          8 => @ret.cast_to(Reg::i64()),
          _ => @ret.make_indirect(),
        }
      }
    } else {
      @ret.make_indirect();
    }
  } else if @uses_x87_return
    && let BackendRepr::Scalar(@scalar) = @ret.layout.backend_repr
    && matches!(@scalar.primitive(), Primitive::Float(Float::F32 | Float::F64))
  {
    pass_on_x87_floating_point_stack(@cx, @ret);
  } else {
    @ret.extend_integer_width_to(32);
  }
}`,`function @classify_ret<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec>(@cx:@C,opts:X86Options,@ret:ArgAbi<$@lt,@Ty>){
    if(@ret.layout.is_x87_f80(@cx)){
        @ret.cast_to(Reg.x87_f80());
        return;
    }
    let @uses_x87_return=@cx.target_spec().options.rustc_abi!==Some(RustcAbi.Softfloat)
        &&opts.flavor!==Flavor.Vectorcall;
    if(@ret.layout.is_aggregate()&&@ret.layout.is_sized()){
        let t=@cx.target_spec().options;
        if(@ret.layout.complex_float(@cx)===Float.F16){
            let kind={Vector:{hint_vector_elem:Primitive.Float(Float.F16)}};
            @ret.cast_to({kind,size:@ret.layout.size});
        }else if(t.abi_return_struct_as_int||opts.reg_struct_return||@ret.layout.is_complex_number(@cx)){
            if(@is_single_fp_element(@ret.layout,@cx)){
                switch(@ret.layout.size.bytes()){
                    case 2n:@ret.cast_to(Reg.f16());break
                    case 4n:case 8n:if(@uses_x87_return)pass_on_x87_floating_point_stack(@cx,@ret)
                    else @ret.cast_to(@ret.layout.size.bytes()===4n?Reg.f32():Reg.f64());break
                    default:@ret.make_indirect()
                }
            }else{
                switch(@ret.layout.size.bytes()){
                    case 1n:@ret.cast_to(Reg.i8());break
                    case 2n:@ret.cast_to(Reg.i16());break
                    case 4n:@ret.cast_to(Reg.i32());break
                    case 8n:@ret.cast_to(Reg.i64());break
                    default:@ret.make_indirect()
                }
            }
        }else{
            @ret.make_indirect();
        }
    }else if(@uses_x87_return&&@ret.layout.backend_repr.tag===BackendRepr.Scalar
        &&matchesTuple(@ret.layout.backend_repr.data.primitive(),"Float",Float.F32,"Float",Float.F64)){
        pass_on_x87_floating_point_stack(@cx,@ret);
    }else{
        @ret.extend_integer_width_to(32n);
    }
}`);
    part(6,`fn @classify_arg<'@lt, @Ty, @C>(@cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>)
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout + HasTargetSpec,
{
  let t = @cx.target_spec();
  let @align_4 = Align::from_bytes(4).unwrap();
  let @align_16 = Align::from_bytes(16).unwrap();
  if @arg.layout.is_x87_f80(@cx) {
    @arg.cast_to(Reg::x87_f80());
    return;
  } else if @arg.layout.is_aggregate() {
    fn @contains_vector<'@lt, @Ty, @C>(@cx: &@C, @layout: TyAndLayout<'@lt, @Ty>) -> bool
    where
      @Ty: TyAbiInterface<'@lt, @C> + Copy,
    {
      match @layout.backend_repr {
        BackendRepr::Scalar(_) | BackendRepr::ScalarPair { .. } => false,
        BackendRepr::SimdVector { .. } => true,
        BackendRepr::Memory { .. } => {
          for i in 0..layout.fields.count() {
            if @contains_vector(@cx, @layout.field(@cx, i)) {
              return true;
            }
          }
          false
        }
        BackendRepr::SimdScalableVector { .. } => {
          panic!("scalable vectors are unsupported")
        }
      }
    }
    let @byval_align = if @arg.layout.align < @align_4 {
      @align_4
    } else if t.is_like_darwin && @contains_vector(@cx, @arg.layout) {
      @align_16
    } else {
      @align_4
    };
    @arg.pass_by_stack_offset(Some(@byval_align));
  } else if t.is_like_darwin {
    @arg.extend_integer_width_to(32);
  } else {
    @arg.extend_integer_width_to_without_assuming_extension(32);
  }
}`,`function @classify_arg<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec>(@cx:@C,@arg:ArgAbi<$@lt,@Ty>){
    let t=@cx.target_spec().options;
    let @align_4=unwrap(Align.from_bytes(4n));
    let @align_16=unwrap(Align.from_bytes(16n));
    if(@arg.layout.is_x87_f80(@cx)){
        @arg.cast_to(Reg.x87_f80());
        return;
    }else if(@arg.layout.is_aggregate()){
        function @contains_vector(@cx:@C,@layout:TyAndLayout<$@lt,@Ty>):bool{
            switch(@layout.backend_repr.tag){
                case BackendRepr.Scalar:case BackendRepr.ScalarPair:return false
                case BackendRepr.SimdVector:return true
                case BackendRepr.Memory:{
                    for(let i=0,n=@layout.fields.count();i<n;i++){
                        if(@contains_vector(@cx,@layout.field(@cx,i))){
                            return true;
                        }
                    }
                    return false
                }
                case BackendRepr.SimdScalableVector:return panic("scalable vectors are unsupported")
            }
        }
        let @byval_align=@arg.layout.align.bytes()<@align_4.bytes()?@align_4:
            t.is_like_darwin&&@contains_vector(@cx,@arg.layout)?@align_16:@align_4;
        @arg.pass_by_stack_offset(Some(@byval_align));
    }else if(t.is_like_darwin){
        @arg.extend_integer_width_to(32n);
    }else{
        @arg.extend_integer_width_to_without_assuming_extension(32n);
    }
}`);
    part(7,`pub(crate) struct @X86CallConv {
  opts: X86Options,
  inregs: X86InRegs,
}`);
    part(8,`impl<'@lt, @Ty, @C> ComputeCallConv<'@lt, @Ty, @C> for @X86CallConv
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout + HasTargetSpec + HasX86AbiOpt,
{
  fn new(@cx: &@C, @conv: CanonAbi, @c_variadic: bool) -> Self {
    let opts = X86Options::new(@cx, @conv);
    @X86CallConv { opts, inregs: X86InRegs::new(opts, @c_variadic) }
  }
  fn compute_ret_abi(&mut self, @cx: &@C, @ret: &mut ArgAbi<'@lt, @Ty>) {
    @classify_ret(@cx, self.opts, @ret);
  }
  fn compute_arg_abi(&mut self, @cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>, @_is_vararg: bool) {
    if !@arg.layout.is_sized() {
      return;
    }
    if @arg.layout.pass_indirectly_in_non_rustic_abis(@cx) {
      @arg.make_indirect();
    } else {
      @classify_arg(@cx, @arg);
    }
    self.inregs.fill_inregs(@cx, @arg);
  }
}`,`export class @X86CallConv<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec & HasX86AbiOpt> extends ComputeCallConv<$@lt,@Ty,@C>{
    constructor(public opts:X86Options,public inregs:X86InRegs){super()}
    static new<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec & HasX86AbiOpt>(@cx:@C,@conv:CanonAbi,@c_variadic:bool){
        let opts=X86Options.new(@cx,@conv);
        return new @X86CallConv<$@lt,@Ty,@C>(opts,X86InRegs.new(opts,@c_variadic))
    }
    compute_ret_abi(@cx:@C,@ret:ArgAbi<$@lt,@Ty>){
        @classify_ret(@cx,this.opts,@ret);
    }
    compute_arg_abi(@cx:@C,@arg:ArgAbi<$@lt,@Ty>,@_is_vararg:bool){
        if(!@arg.layout.is_sized()){
            return;
        }
        if(@arg.layout.pass_indirectly_in_non_rustic_abis(@cx)){
            @arg.make_indirect();
        }else{
            @classify_arg(@cx,@arg);
        }
        this.inregs.fill_inregs(@cx,@arg);
    }
}`);
    part(9,`pub(crate) struct X86InRegs {
  free_regs: u64,
}`);
    part(10,`impl X86InRegs {
  pub(crate) fn new(opts: X86Options, @c_variadic: bool) -> Self {
    let free_regs = match opts.flavor {
      _ if @c_variadic => 0,
      Flavor::Fastcall | Flavor::Vectorcall => 2,
      Flavor::General { regparam: None } => 0,
      Flavor::General { regparam: Some(n) } => u64::from(n.get()),
    };
    X86InRegs { free_regs }
  }
  pub(crate) fn fill_inregs<'@lt, @Ty, @C>(&mut self, @cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>)
  where
    @Ty: TyAbiInterface<'@lt, @C> + Copy,
  {
    if self.free_regs == 0 {
      return;
    }
    let attrs = match @arg.mode {
      PassMode::Indirect { ref mut attrs, address_space: _, mode: IndirectMode::Pointer } => {
        if self.free_regs > 0 {
          self.free_regs -= 1;
          attrs.set(ArgAttribute::InReg);
        }
        return;
      }
      PassMode::Ignore | PassMode::Indirect { attrs: _, address_space: _, mode: _ } => {
        return;
      }
      PassMode::Cast { .. } if @arg.layout.is_x87_f80(@cx) => return,
      PassMode::Direct(ref mut attrs) => attrs,
      PassMode::Pair(..)
      | PassMode::IndirectUnsized { attrs: _, meta_attrs: _ }
      | PassMode::Cast { .. } => {
        unreachable!("x86 shouldn't be passing arguments by {:?}", @arg.mode)
      }
    };
    let unit = @arg.layout.homogeneous_aggregate(@cx).unwrap().unit().unwrap();
    assert_eq!(unit.size, @arg.layout.size);
    if matches!(unit.kind, RegKind::Float | RegKind::Vector { .. }) {
      return;
    }
    let size_in_regs = @arg.layout.size.bits().div_ceil(32);
    if size_in_regs == 0 {
      return;
    }
    if size_in_regs > self.free_regs {
      self.free_regs = 0;
      return;
    }
    self.free_regs -= size_in_regs;
    if @arg.layout.size.bits() <= 32 && unit.kind == RegKind::Integer {
      attrs.set(ArgAttribute::InReg);
    }
    if self.free_regs == 0 {
      return;
    }
  }
}`,`export class X86InRegs{
    constructor(public free_regs:u64){}
    static new(opts:X86Options,@c_variadic:bool){
        let free_regs=@c_variadic?0n:
            opts.flavor===Flavor.Fastcall||opts.flavor===Flavor.Vectorcall?2n:
            opts.flavor.regparam===None?0n:BigInt(opts.flavor.regparam.get())
        return new X86InRegs(free_regs)
    }
    fill_inregs<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C>(@cx:@C,@arg:ArgAbi<$@lt,@Ty>){
        let self=this
        if(self.free_regs===0n){return;}
        let attrs
        let m=@arg.mode; switch(m.PassMode){
            case PassMode.Indirect:{
                let {attrs,mode} =m;
                if(mode===IndirectMode.Pointer&&self.free_regs>0n){
                    self.free_regs-=1n;
                    attrs.set(ArgAttribute.InReg);
                }
                return;
            }
            case PassMode.Ignore:return
            case PassMode.Direct:attrs=m.Direct;break
            case PassMode.Cast:if(@arg.layout.is_x87_f80(@cx))return
            case PassMode.Pair:
            case PassMode.IndirectUnsized:
                return unreachable("x86 shouldn't be passing arguments by {:?}",m.PassMode,PassMode)
        }
        let unit=unwrapOption(unwrap(@arg.layout.homogeneous_aggregate(@cx)).unit());
        assert_eq(unit.size.bytes(),@arg.layout.size.bytes());
        if(unit.kind===RegKind.Float||typeof unit.kind==="object"){
            return;
        }
        let size_in_regs=u64.div_ceil(@arg.layout.size.bits(),32n);
        if(size_in_regs===0n){
            return;
        }
        if(size_in_regs>self.free_regs){
            self.free_regs=0n;
            return;
        }
        self.free_regs-=size_in_regs;
        if(@arg.layout.size.bits()<=32n&&unit.kind===RegKind.Integer){
            attrs.set(ArgAttribute.InReg);
        }
        if(self.free_regs===0n){return;}
    }
}`);
    part(11,`pub(crate) fn compute_rust_abi_info<'@lt, @Ty, @C>(@cx: &@C, fn_abi: &mut FnAbi<'@lt, @Ty>)
where
  @Ty: TyAbiInterface<'@lt, @C> + Copy,
  @C: HasDataLayout + HasTargetSpec,
{
  if !fn_abi.ret.is_ignore() {
    let has_float = match fn_abi.ret.layout.backend_repr {
      BackendRepr::Scalar(s) => matches!(s.primitive(), Primitive::Float(_)),
      BackendRepr::ScalarPair { a: s1, b: s2, b_offset: _ } => {
        matches!(s1.primitive(), Primitive::Float(_))
          || matches!(s2.primitive(), Primitive::Float(_))
      }
      _ => false,
    };
    if has_float {
      if @cx.target_spec().rustc_abi == Some(RustcAbi::X86Sse2)
        && fn_abi.ret.layout.backend_repr.is_scalar()
        && fn_abi.ret.layout.size.bits() <= 128
      {
        fn_abi.ret.cast_to(Reg::opaque_vector(fn_abi.ret.layout.size));
      } else if fn_abi.ret.layout.size <= Primitive::Pointer(AddressSpace::ZERO).size(@cx) {
        fn_abi.ret.cast_to(Reg { kind: RegKind::Integer, size: fn_abi.ret.layout.size });
      } else {
        fn_abi.ret.make_indirect();
      }
      return;
    }
  }
}`,`export function compute_rust_abi_info<$@lt,@Ty extends TyAbiInterface<$@lt,@C,@Ty>,@C extends HasDataLayout & HasTargetSpec>(@cx:@C,fn_abi:FnAbi<$@lt,@Ty>){
    if(!fn_abi.ret.is_ignore()){
        let {backend_repr:repr}=fn_abi.ret.layout;
        let has_float;
        switch(repr.tag){
            case BackendRepr.Scalar:{
                has_float=hasTag(repr.data.primitive(),"Float");
                break
            }
            case BackendRepr.ScalarPair:{
                let {a:s1,b:s2}=repr;
                has_float=hasTag(s1.primitive(),"Float")||hasTag(s2.primitive(),"Float");
                break
            }
            default:has_float=false;
        }
        if(has_float){
            if(@cx.target_spec().options.rustc_abi===Some(RustcAbi.X86Sse2)
               &&fn_abi.ret.layout.backend_repr.tag===BackendRepr.Scalar
               &&fn_abi.ret.layout.size.bits()<=128n){
                fn_abi.ret.cast_to(Reg.opaque_vector(fn_abi.ret.layout.size));
            }else if(fn_abi.ret.layout.size.bytes()<=@cx.data_layout().pointer_size_in(AddressSpace.ZERO).bytes()){
                fn_abi.ret.cast_to({kind:RegKind.Integer,size:fn_abi.ret.layout.size});
            }else{
                fn_abi.ret.make_indirect();
            }
            return;
        }
    }
}`);
  }
  distinct([...Object.values(env).map(v=>v[0]),"pair","kind","self","repr","call","regparm","attrs","opts","n","i","size","primitive","s1","s2","s","Math","BigInt","Some","None","panic","unreachable"]);
  return [...header,uses,"",...items.flatMap((v,i)=>[...v.docs,...v.comments,output[i],""]),...footer].join("\n").trimEnd()+"\n";
}

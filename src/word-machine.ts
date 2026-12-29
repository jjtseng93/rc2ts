// Resolve recursive layouts into half-word slots. The private slot
// mutates in place, while copying a pair recreates its independent words.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {matchArms} from "./fragment";
import type {Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import type {RecordIndex} from "./record-index";
import {registerPrefix} from "./register-prefix";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";

function message(token:Row){
  const text=token.length===1&&stringToken(token[0]);
  need(typeof text==="string"&&!/[{}@]/.test(text),"unsupported ABI diagnostic");
  return JSON.stringify(text);
}
function floats(row:Row,base:Captures){
  const arms=matchArms(inside(row));
  need(arms.length===7,"floating ABI arms");
  read(arms[0].pattern,`Float::F128`);
  const a0=read(arms[0].value,`{ @double_words[@index] = @double::F128Start; @double_words[@index + 1] = @double::F128End; }`,base);
  read(arms[1].pattern,`Float::F64`);
  const a1=read(arms[1].value,`{ @double_words[@index] = @double::F64; }`,base);
  read(arms[2].pattern,`Float::F32`);
  const a2=read(arms[2].value,`match &mut @double_words[@index] { @double::Words(@words) => { @words[(@offset.bytes_usize() % 8) / 4] =
    @wordType::F32; } _ => unreachable!(), }`,base);
  read(arms[3].pattern,`Float::F16`);
  const a3=read(arms[3].value,`{ }`,base);
  const unsupported=new Set(["F16B","X87F80","PpcF128"]);
  const errors=arms.slice(4).map(({pattern,value})=>{
    const kind=read(pattern,"Float::@kind").kind[0];
    need(unsupported.delete(kind),"unknown or repeated float");
    const msg=message(read(value,"unreachable!(@@msg)").msg);
    return "                            case Float."+kind+":unreachable("+msg+");";
  });
  return [
    print(a0,`                            case Float.F128:
                                @double_words[@index].kind=@double.F128Start;
                                @double_words[@index+1].kind=@double.F128End;
                                break;`),
    print(a1,`                            case Float.F64:
                                @double_words[@index].kind=@double.F64;
                                break;`),
    print(a2,`                            case Float.F32:{
                                if(@double_words[@index].kind===@double.Words){
                                    const @words=@double_words[@index].words;
                                    @words[(@offset.bytes_usize()%8)>>2]=@wordType.F32;
                                }else unreachable();
                                break;
                            }`),
    print(a3,`                            case Float.F16:break;`),
    ...errors,
  ].join("\n");
}
function collect(row:Row,base:Captures){
  const q=read(row,`fn @collect<'@lt, @Ty, @C>(@cx: &@C, @arg_layout: &TyAndLayout<'@lt, @Ty>, @offset: Size, @double_words:
    &mut [@double; 4],) where @Ty: TyAbiInterface<'@lt, @C> + Copy, @C: HasDataLayout, { match
    @arg_layout.backend_repr { BackendRepr::Scalar(@scalar) => match @scalar.primitive() {
    Primitive::Float(@float) => { if @offset.is_aligned(Ord::min(@float.align(@cx), Align::EIGHT)) { let
    @index = @offset.bytes_usize() / 8; match @float @@floats } else { } } Primitive::Bool |
    Primitive::Int(_, _) | Primitive::Pointer(_) => { } }, BackendRepr::SimdVector {..} => {}
    BackendRepr::SimdScalableVector {..} => {} BackendRepr::ScalarPair {..} | BackendRepr::Memory {..} =>
    match @arg_layout.fields @@fields, } }`,base);
  const f=read(q.fields,`{ FieldsShape::Primitive => { unreachable!(@@diagnostic) } FieldsShape::Union(_) => { if
    !@arg_layout.is_zst() { if @arg_layout.is_transparent() { let @non_1zst_elem =
    @arg_layout.non_1zst_field(@cx).expect(@@missing).1; @collect(@cx, &@non_1zst_elem, @offset,
    @double_words); } } } FieldsShape::Array {..} => {} FieldsShape::Arbitrary {..} => match
    @arg_layout.variants { Variants::Multiple {..} => {} Variants::Single {..} | Variants::Empty => { for @i
    in @arg_layout.fields.index_by_increasing_offset() { @collect(@cx, &@arg_layout.field(@cx, @i), @offset
    + @arg_layout.fields.offset(@i), @double_words,); } } }, }`,q);
  return [print(q,`function @collect<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout>(
    @cx:@C,@arg_layout:TyAndLayout<unknown,@Ty>,@offset:Size,@double_words:Slot[],
){
    switch(@arg_layout.backend_repr.tag){
        case BackendRepr.Scalar:{
            const @scalar=@arg_layout.backend_repr.data;
            const p:Primitive=@scalar.primitive();
            switch(p[0]){
                case "Float":{
                    const @float=p[1];
                    if(@offset.is_aligned(Float_align(@float,@cx).min(Align.EIGHT))){
                        const @index=Math.floor(@offset.bytes_usize()/8);
                        switch(@float){`),floats(q.floats,q),print(f,`                        }
                    }
                    break;
                }
                case "Bool":case "Int":case "Pointer":break;
            }
            break;
        }
        case BackendRepr.SimdVector:
        case BackendRepr.SimdScalableVector:break;
        case BackendRepr.ScalarPair:case BackendRepr.Memory:switch(@arg_layout.fields.tag){
            case FieldsShape.Primitive:unreachable(${message(f.diagnostic)});
            case FieldsShape.Union:
                if(!@arg_layout.is_zst()){
                    if(@arg_layout.is_transparent()){
                        const pair=non_1zst_field(@arg_layout,@cx);
                        if(!pair)panic(${message(f.missing)});
                        const @non_1zst_elem=pair.second;
                        @collect(@cx,@non_1zst_elem,@offset,@double_words);
                    }
                }
                break;
            case FieldsShape.Array:break;
            case FieldsShape.Arbitrary:switch(@arg_layout.variants.kind){
                case Variants.Multiple:break;
                case Variants.Single:case Variants.Empty:
                    for(const @i of @arg_layout.fields.index_by_increasing_offset()){
                        @collect(
                            @cx,
                            @arg_layout.field(@cx,@i),
                            @offset.add(@arg_layout.fields.offset(@i)),
                            @double_words,
                        );
                    }
            }
        }
    }
}`)].join("\n");
}
function classify(row:Row,base:Captures){
  const q=read(row,`fn @classify<'@lt, @Ty, @C>(@cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>, @in_registers_max: Size,
    @total_double_word_count: &mut usize,) where @Ty: TyAbiInterface<'@lt, @C> + Copy, @C: HasDataLayout, {
    let @pad = !@total_double_word_count.is_multiple_of(2) && @arg.layout.align.bytes() == 16; let
    @double_word_count = @arg.layout.size.bytes_usize().div_ceil(8); let @start_double_word_count =
    *@total_double_word_count + usize::from(@pad); if @arg.layout.pass_indirectly_in_non_rustic_abis(@cx) {
    @arg.make_indirect(); *@total_double_word_count += 1; return; } if !@arg.layout.is_aggregate() {
    @arg.extend_integer_width_to(64); *@total_double_word_count = @start_double_word_count +
    @double_word_count; return; } let @total = @arg.layout.size; if @total > @in_registers_max {
    @arg.make_indirect(); *@total_double_word_count += 1; return; } *@total_double_word_count =
    @start_double_word_count + @double_word_count; if let Some(Numeric::Int(Integer::I8 | Integer::I16, _))
    = @arg.layout.complex_number(@cx) { @arg.cast_to(Reg { kind: RegKind::Integer, size: @total }); return;
    } const @ARGUMENT_REGISTERS: usize = 8; let mut @double_words = [@double::Words([@wordType::Integer;
    2]); @ARGUMENT_REGISTERS / 2]; @collect(@cx, &@arg.layout, Size::ZERO, &mut @double_words); let mut
    @regs = ArrayVec::new(); let mut @attrs = ArgAttribute::empty(); for (@index, @double_word) in
    @double_words.into_iter().enumerate() { if @arg.layout.size.bytes_usize() <= @index * 8 { break; } match
    @double_word @@packing } let @cast_target = match @regs.as_slice() { [reg] => CastTarget::from(*reg), _
    => CastTarget::prefixed(@regs, Uniform::new(Reg::i8(), Size::ZERO)), };
    @arg.cast_to_and_pad_i32(@cast_target.with_attrs(@attrs.into()), u8::from(@pad)); }`,base);
  const packs=matchArms(inside(q.packing));
  need(packs.length===6,"register groups");
  read(packs[0].pattern,`@double::F128Start if (@start_double_word_count + @index).is_multiple_of(2)`,q);
  const a0=read(packs[0].value,`{ @regs.push(Reg::f128()); }`,q);
  read(packs[1].pattern,`@double::F128Start`,q);
  const a1=read(packs[1].value,`{ @regs.push(Reg::i64()); @regs.push(Reg::i64()); }`,q);
  read(packs[2].pattern,`@double::F128End`,q);
  const a2=read(packs[2].value,`{}`,q);
  read(packs[3].pattern,`@double::F64`,q);
  const a3=read(packs[3].value,`@regs.push(Reg::f64())`,q);
  read(packs[4].pattern,`@double::Words([@wordType::Integer, @wordType::Integer])`,q);
  read(packs[4].value,`@regs.push(Reg::i64())`,q);
  const p5=read(packs[5].pattern,`@double::Words(@words)`,q);
  const a5=read(packs[5].value,`{ @attrs |= ArgAttribute::InReg; for @word in @words { match @word { @wordType::F32 =>
    @regs.push(Reg::f32()), @wordType::Integer => @regs.push(Reg::i32()), } } }`,p5);
  return [
    print(a5,`function @classify<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout>(
    @cx:@C,@arg:ArgAbi<unknown,@Ty>,@in_registers_max:Size,@total_double_word_count:MutU64,
){
    const @pad=!@total_double_word_count.is_multiple_of(2n)&&@arg.layout.align.bytes()===16n;
    const @double_word_count=u64.div_ceil(@arg.layout.size.bytes(),8n);
    const @start_double_word_count=@total_double_word_count.add(BigInt(@pad));
    if(@arg.layout.pass_indirectly_in_non_rustic_abis(@cx)){
        @arg.make_indirect();
        @total_double_word_count.v+=1n;
        return;
    }
    if(!@arg.layout.is_aggregate()){
        @arg.extend_integer_width_to(64n);
        @total_double_word_count.v=@start_double_word_count+@double_word_count;
        return;
    }
    const @total=@arg.layout.size;
    if(@total.bytes()>@in_registers_max.bytes()){
        @arg.make_indirect();
        @total_double_word_count.v+=1n;
        return;
    }
    @total_double_word_count.v=@start_double_word_count+@double_word_count;
    const component=@arg.layout.complex_number(@cx);
    if(component?.tag===Numeric.Int&&tupleIs(component.data,Integer.I8,Integer.I16)){
        @arg.cast_to({kind:RegKind.Integer,size:@total});
        return;
    }
    const @ARGUMENT_REGISTERS:usize=8;
    const @double_words=Array.from({length:@ARGUMENT_REGISTERS/2},()=>new Slot);
    @collect(@cx,@arg.layout,Size.ZERO,@double_words);
    const @regs=new ArrayVec<Reg,8>(8);
    let @attrs=ArgAttribute.empty();
    for(const @index of @double_words.keys()){
        const {kind:@double_word,${a5.words[0]==="words"?"words":"words:@words"}}=@double_words.at(@index)!;
        if(@arg.layout.size.bytes_usize()<=@index*8){break;}
        switch(@double_word){`),
    print(a0,`            case @double.F128Start:
                if(u64.is_multiple_of(@total_double_word_count.check(@start_double_word_count+BigInt(@index)),2n)){
                    @regs.push(Reg.f128());
                }else{`),
    print(a1,`                    @regs.push(Reg.i64());
                    @regs.push(Reg.i64());
                }
                break;`),
    print(a2,`            case @double.F128End:break;`),
    print(a3,`            case @double.F64:@regs.push(Reg.f64());break;`),
    print(a5,`            case @double.Words:{
                if(@words[0]===@wordType.Integer&&@words[1]===@wordType.Integer){
                    @regs.push(Reg.i64());`),
    print(a5,`                }else{
                    @attrs=[@attrs[0]|ArgAttribute.InReg[0]];
                    for(const @word of [...@words]){
                        switch(@word){
                            case @wordType.F32:@regs.push(Reg.f32());break;
                            case @wordType.Integer:@regs.push(Reg.i32());break;
                        }
                    }
                }
            }
        }`),
    print(q,`    }
    const @cast_target=@regs.len()===1?CastTarget.fromReg(@regs.as_slice()[0]):
        CastTarget.prefixed(@regs,Uniform.new(Reg.i8(),Size.ZERO));
    @arg.cast_to_and_pad_i32(CastTarget.with_attrs(@cast_target,ArgAttributes.from(@attrs)),Number(@pad));
}`),
  ].join("\n");
}
function machine(row:Row,base:Captures,checked:boolean){
  const q=read(row,`impl<'@lt, @Ty, @C> ComputeCallConv<'@lt, @Ty, @C> for @receiver where @Ty: TyAbiInterface<'@lt, @C> +
    Copy, @C: HasDataLayout + HasTargetSpec, { fn new(@cx: &@C, @_conv: CanonAbi, @_c_variadic: bool) ->
    Self { let passes_zsts = matches!(@cx.target_spec().os, Os::Linux); Self { passes_zsts,
    @double_word_count: 0 } } fn passes_zsts(&self) -> bool { self.passes_zsts } fn compute_ret_abi(&mut
    self, @cx: &@C, @ret: &mut ArgAbi<'@lt, @Ty>) { if !@ret.is_ignore() && @ret.layout.is_sized() {
    @classify(@cx, @ret, Size::from_bytes(@@retLimit), &mut 0); } } fn compute_arg_abi(&mut self, @cx: &@C,
    @arg: &mut ArgAbi<'@lt, @Ty>, @_is_vararg: bool) { if !@arg.layout.is_sized() { return; } if
    @arg.is_ignore() { @arg.make_indirect_from_ignore(); self.@double_word_count += 1; return; }
    @classify(@cx, @arg, Size::from_bytes(@@argLimit), &mut self.@double_word_count); } }`,base);
  const mode=checked?"":",false";
  // The array contains four eight-byte slots. Refuse a larger aggregate
  // bound unless the caller and classifier change their storage together.
  function limit(tokens:Row){
    const n=tokens.length===1&&typedIntegerText(tokens[0],"usize");
    need(n&&Number(n)<=32,"out of range slot limit");
    return n;
  }
  return print(q,`export class @receiver<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout&HasTargetSpec> extends ComputeCallConv<unknown,@Ty,@C>{
    private @double_word_count=new MutU64(0n${mode});
    private constructor(private _passes_zsts:bool){super()}
    static new<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout&HasTargetSpec>(@cx:@C,@_conv:CanonAbi,@_c_variadic:bool){
        const passes_zsts=@cx.target_spec().options.os===Os.Linux;
        return new @receiver<@Ty,@C>(passes_zsts);
    }
    passes_zsts():bool{return this._passes_zsts}
    compute_ret_abi(@cx:@C,@ret:ArgAbi<unknown,@Ty>){
        if(!@ret.is_ignore()&&@ret.layout.is_sized()){
            @classify(@cx,@ret,Size.from_bytes(${limit(q.retLimit)}),new MutU64(0n${mode}));
        }
    }
    compute_arg_abi(@cx:@C,@arg:ArgAbi<unknown,@Ty>,@_is_vararg:bool){
        if(!@arg.layout.is_sized()){
            return;
        }
        if(@arg.is_ignore()){
            @arg.make_indirect_from_ignore();
            this.@double_word_count.v+=1n;
            return;
        }
        @classify(@cx,@arg,Size.from_bytes(${limit(q.argLimit)}),this.@double_word_count);
    }
}`);
}
export function wordMachine(tokens:Row,open:(()=>RecordIndex)|undefined,cfg:ReadonlySet<string>|undefined){
  if(!open||!["ArrayVec","ArgAttribute","Numeric","ComputeCallConv","FieldsShape","div_ceil","HasTargetSpec"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,`use arrayvec::ArrayVec; use rustc_abi::{ Align, BackendRepr, CanonAbi, FieldsShape, Float,
    HasDataLayout, Integer, Numeric, Primitive, Reg, RegKind, Size, TyAbiInterface, TyAndLayout, Variants,
    }; use crate::callconv::{ArgAbi, ArgAttribute, CastTarget, ComputeCallConv, Uniform}; use
    crate::spec::{HasTargetSpec, Os};`))return;
  need(items.length===6,"word machine items");
  need(cfg&&cfg.has("target_pointer_width=64"),"64-bit ABI word count required");
  const checked=cfg.has("debug_assertions");
  const [long,short,visit,pack,state,impl]=items.map(i=>i.body);
  const base=read(long,`#[derive(Copy, Clone)] enum @double { F64, F128Start, F128End, Words([@wordType; 2]), }`);
  read(short,`#[derive(Copy, Clone)] enum @wordType { F32, Integer, }`,base);
  const value=read(state,`pub(crate) struct @receiver { passes_zsts: bool, @double_word_count: usize, }`);
  const names={...base,collect:[visit[1]],classify:[pack[1]],receiver:value.receiver};
  distinct(Object.values(names).map(v=>v[0]).concat("Slot","Reg","Integer","Size","MutU64"));
  const body=[
    print(base,`enum @double {F64,F128Start,F128End,Words}`),
    print(base,`enum @wordType {F32,Integer}
class Slot {
    kind=@double.Words;
    words=new Uint8Array([@wordType.Integer,@wordType.Integer]);
}`),
    collect(visit,names),classify(pack,names),"",machine(impl,{...names,...value},checked),
  ];
  registerPrefix(open(),{abi:{enum:["Variants"],struct:["Align"]},root:{}},[
    "public os: Os","Linux:","export function non_1zst_field","export function Float_align",
    "empty(): ArgAttribute","public add(this: Size, other: Size): Size",
  ],"Os");
  return [...header,`import {ArrayVec,MutU64,u64,tupleIs,bool,unreachable,panic,usize} from "@rc2ts/compat";
import {Align,BackendRepr,CanonAbi,FieldsShape,Float,Float_align,HasDataLayout,Integer,Numeric,Primitive,Reg,RegKind,Size,TyAbiInterface,TyAndLayout,Variants} from "@/rustc_abi";
import {non_1zst_field} from "@/rustc_abi/layout/ty";
import {ArgAbi,ArgAttribute,ArgAttributes,CastTarget,ComputeCallConv,Uniform} from ".";
import {HasTargetSpec,Os} from "@/rustc_target/spec";`,"",
    ...items.flatMap((item,i)=>[...item.docs,...item.comments,...body[i]?[body[i],""]:[]]),...footer].join("\n").trimEnd()+"\n";
}

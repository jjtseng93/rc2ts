// Lower a paired layout classifier, a floating-point register selector
// and a stateful offset cursor. Resolve both bounded receivers and their
// nested conversion constructors through the ordinary payload graph.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {matchArms} from "./fragment";
import type {Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import type {RecordIndex} from "./record-index";
import {ReceiverGraph,contract} from "./receiver-contract";
import {arrayVector} from "./payload-vectors";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";

function message(row:Row){
  const text=row.length===1&&stringToken(row[0]);
  need(typeof text==="string"&&!/[{}]/.test(text),"unsupported formatting in ABI diagnostic");
  return JSON.stringify(text);
}
function number(row:Row){
  const n=row.length===1&&typedIntegerText(row[0],"u64");
  need(n,"invalid register width or count");
  return n;
}
function extension(row:Row,base:Captures){
  const q=read(row,`fn @extension<@Ty>(@arg: &mut ArgAbi<'_, @Ty>, @bits: u64) { if let BackendRepr::Scalar(@scalar) =
    @arg.layout.backend_repr && let Primitive::Int(Integer::I32, Signedness::Unsigned) = @scalar.primitive()
    && let PassMode::Direct(ref mut @attrs) = @arg.mode { @attrs.ext(ArgExtension { signedness:
    Signedness::Signed, with_assumption: true }); return; } @arg.extend_integer_width_to(@bits); }`,base);
  return print(q,`function @extension<@Ty>(@arg:ArgAbi<unknown,@Ty>,@bits:u64){
    if(@arg.layout.backend_repr.tag===BackendRepr.Scalar){
        const @scalar=@arg.layout.backend_repr.data;
        const p:Primitive=@scalar.primitive();
        if(p[0]==="Int"&&p[1]===Integer.I32&&p[2]===Signedness.Unsigned&&@arg.mode.PassMode===PassMode.Direct){
            const @attrs=@arg.mode.Direct;
            @attrs.ext({signedness:Signedness.Signed,with_assumption:true} satisfies ArgExtension);
            return;
        }
    }
    @arg.extend_integer_width_to(@bits);
}`);
}
function collect(row:Row,base:Captures){
  const q=read(row,`fn @collect<'@lt, @Ty, @C>(@cx: &@C, @layout: TyAndLayout<'@lt, @Ty>,) -> Option<@pairType<'@lt, @Ty>>
    where @Ty: TyAbiInterface<'@lt, @C> + Copy, @C: HasDataLayout, { let mut @found = None; for @field_idx
    in @layout.fields.index_by_increasing_offset() { let @field = @layout.field(@cx, @field_idx); if
    @field.has_trivial_abi() { continue; } match @found { None => {
    assert_eq!(@layout.fields.offset(@field_idx), Size::ZERO); @found = Some(@pairType::Single(@field)); }
    Some(@pairType::Single(@arg0)) => { let @offset = @layout.fields.offset(@field_idx); @found =
    Some(@pairType::OffsetPair(@arg0, @offset, @field)); } Some(@pairType::OffsetPair(..)) => { @found =
    None; break; } } } @found }`,base);
  return print(q,`function @collect<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout>(
    @cx:@C,@layout:TyAndLayout<unknown,@Ty>,
):Option<Pair<@Ty>>{
    let @found:Option<Pair<@Ty>>=None;
    for(const @field_idx of @layout.fields.index_by_increasing_offset()){
        const @field=@layout.field(@cx,@field_idx);
        if(@field.has_trivial_abi())continue;
        if(@found===None){
            assert_eq(@layout.fields.offset(@field_idx).bytes(),Size.ZERO.bytes());
            @found=new Pair(@pairType.Single,@field);
        }else if(@found.tag===@pairType.Single){
            const @arg0:TyAndLayout<unknown,@Ty>=@found.arg0;
            const @offset=@layout.fields.offset(@field_idx);
            @found=new Pair(@pairType.OffsetPair,@arg0,@offset,@field);
        }else{
            @found=None;
            break;
        }
    }
    return @found;
}`);
}
function choose(row:Row,base:Captures){
  const q=read(row,`fn @choose<'@lt, @Ty, @C>(@field: TyAndLayout<'@lt, @Ty>) -> Option<Reg> where @Ty: TyAbiInterface<'@lt,
    @C> + Copy, @C: HasDataLayout, { match @field.backend_repr { BackendRepr::Scalar(@scalar) => match
    @scalar.primitive() { Primitive::Float(@float) => { match @float @@cases } _ => None, }, _ => None,
    } }`,base);
  const variants=new Set(["F16","F16B","F32","F64","F128","X87F80","PpcF128"]);
  const lines=matchArms(inside(q.cases)).map(({pattern,value})=>{
    const kind=read(pattern,"Float::@kind").kind[0];
    need(variants.delete(kind),"unknown or repeated float");
    let rhs:string;
    if(bind(value,"None"))rhs="return None";
    else if(bind(value,"Some(Reg::@ctor())",{ctor:[kind.toLowerCase()]})&&["F32","F64","F128"].includes(kind))
      rhs="return Some(Reg."+kind.toLowerCase()+"())";
    else rhs="unreachable("+message(read(value,"unreachable!(@@text)").text)+")";
    return "        case Float."+kind+":"+rhs+";";
  });
  need(!variants.size,"missing float");
  return [print(q,`function @choose<@Ty>(@field:TyAndLayout<unknown,@Ty>):Option<Reg>{
    if(@field.backend_repr.tag!==BackendRepr.Scalar)return None;
    const @scalar=@field.backend_repr.data;
    const p=@scalar.primitive();
    if(p[0]!=="Float")return None;
    const @float=p[1];
    switch(@float){`),...lines,"    }","}"].join("\n");
}
function returns(row:Row,base:Captures){
  const q=read(row,`fn @returns<'@lt, @Ty, @C>(@cx: &@C, @ret: &mut ArgAbi<'@lt, @Ty>, @offset: &mut Size) where @Ty:
    TyAbiInterface<'@lt, @C> + Copy, @C: HasDataLayout, { if !@ret.layout.is_aggregate() { @extension(@ret,
    @@width); return; } let @size = @ret.layout.size; let @bits = @size.bits(); if @bits <= @@limit { if let
    Some(@component) = @ret.layout.complex_number(@cx) { match @component { Numeric::Int(Integer::I8 |
    Integer::I16 | Integer::I32, _) => { @ret.cast_to(Reg { kind: RegKind::Integer, @size }); } _ => { let
    @reg = Reg { kind: @component.reg_kind(), size: @component.size() };
    @ret.cast_to(CastTarget::pair(@reg, @reg)); } } return; } let @layout =
    @ret.layout.peel_transparent_wrappers_from_non_1zst(@cx); if let FieldsShape::Arbitrary {..} =
    @layout.fields { match @collect(@cx, @layout) { Some(@pairType::Single(@arg0)) => { if let Some(@reg) =
    @choose(@arg0) { @ret.cast_to_with_attrs(@reg, ArgAttribute::InReg.into()); return; } }
    Some(@pairType::OffsetPair(@arg0, @offset, @arg1)) => { if let Some(@reg0) = @choose(@arg0) && let
    Some(@reg1) = @choose(@arg1) { @ret.cast_to_with_attrs(CastTarget::offset_pair(@reg0, @offset, @reg1),
    ArgAttribute::InReg.into(),); return; } } _ => {} } } @ret.cast_to(Uniform::new(Reg::i64(), @size)); }
    else { @ret.make_indirect(); *@offset += @cx.data_layout().pointer_size(); } }`,base);
  return print(q,`function @returns<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout>(@cx:@C,@ret:ArgAbi<unknown,@Ty>,@offset:Mut<Size>){
    if(!@ret.layout.is_aggregate()){
        @extension(@ret,${number(q.width)});
        return;
    }
    const @size=@ret.layout.size;
    const @bits=@size.bits();
    if(@bits<=${number(q.limit)}){
        const @component=@ret.layout.complex_number(@cx);
        if(@component!==None){
            const data=@component.data;
            if(@component.tag===Numeric.Int&&Array.isArray(data)&&[Integer.I8,Integer.I16,Integer.I32].includes(data[0])){
                @ret.cast_to({kind:RegKind.Integer,@size});
            }else{
                const @reg={kind:@component.reg_kind(),size:@component.size()};
                @ret.cast_to(CastTarget.pair(@reg,@reg));
            }
            return;
        }
        const @layout=@ret.layout.peel_transparent_wrappers_from_non_1zst(@cx);
        if(@layout.fields.tag===FieldsShape.Arbitrary){
            const pair=@collect(@cx,@layout);
            switch(pair?.tag){
                case @pairType.Single:{
                    const @arg0=pair.arg0;
                    const @reg=@choose(@arg0);
                    if(@reg!==None){
                        @ret.cast_to_with_attrs(@reg,ArgAttributes.from(ArgAttribute.InReg));
                        return;
                    }
                    break;
                }
                case @pairType.OffsetPair:{
                    const @arg0=pair.arg0,@offset=pair.offset,@arg1=pair.arg1;
                    const @reg0=@choose(@arg0);
                    if(@reg0!==None){
                        const @reg1=@choose(@arg1!);
                        if(@reg1!==None){
                            @ret.cast_to_with_attrs(CastTarget.offset_pair(@reg0,@offset!,@reg1),ArgAttributes.from(ArgAttribute.InReg));
                            return;
                        }
                    }
                }
            }
        }
        @ret.cast_to(Uniform.new(Reg.i64(),@size));
    }else{
        @ret.make_indirect();
        @offset.v=@offset.v.add(@cx.data_layout().pointer_size());
    }
}`);
}
function numeric(row:Row,base:Captures){
  const arms=matchArms(inside(row));
  need(arms.length===6,"numeric ABI arms");
  read(arms[0].pattern,`Numeric::Float(Float::F16B)`);
  const a0=read(arms[0].value,`unreachable!(@@msg)`,base);
  read(arms[1].pattern,`Numeric::Float(Float::F16 | Float::X87F80 | Float::PpcF128)`);
  const a1=read(arms[1].value,`{ unreachable!(@@msg) }`,base);
  read(arms[2].pattern,`Numeric::Float(Float::F32 | Float::F64)`);
  const a2=read(arms[2].value,`{ if @curr_offset.bytes() / @slot.bytes() + 2 <= @NUM_ARG_SLOTS { *@offset = @curr_offset + @slot * 2;
    let @unit = Reg { kind: RegKind::Float, size: @component.size() }; let @cast_target =
    CastTarget::from(Uniform::new(@unit, @size)); @arg.cast_to(@cast_target); return; }
    @arg.cast_to_and_pad_i32(Uniform::new(Reg::i64(), @size), @pad_i32); }`,base);
  read(arms[3].pattern,`Numeric::Float(Float::F128)`);
  const a3=read(arms[3].value,`{ let @reg = Reg { kind: RegKind::Float, size: @layout.field(@cx, 0).size };
    @arg.cast_to_and_pad_i32(CastTarget::pair(@reg, @reg), @pad_i32); }`,base);
  read(arms[4].pattern,`Numeric::Int(Integer::I8 | Integer::I16 | Integer::I32, _)`);
  const a4=read(arms[4].value,`{ let @cast_target = CastTarget::from(Reg { kind: RegKind::Integer, @size });
    @arg.cast_to(@cast_target.with_attrs(ArgAttribute::InReg.into())); }`,base);
  read(arms[5].pattern,`Numeric::Int(Integer::I64 | Integer::I128, _)`);
  const a5=read(arms[5].value,`{ let @cast_target = CastTarget::from(Reg { kind: RegKind::Integer, @size });
    @arg.cast_to(@cast_target); }`,base);
  return [print(base,`        const payload=@component.data;
        const integer=Array.isArray(payload)?payload[0]:None;
        switch(@component.tag){
            case Numeric.Float:switch(@component.data){
                case Float.F16B:unreachable(${message(a0.msg)});
                case Float.F16:case Float.X87F80:case Float.PpcF128:
                    unreachable(${message(a1.msg)});`),
    print(a2,`                case Float.F32:case Float.F64:{
                    if(@curr_offset.bytes()/@slot.bytes()+2n<=@NUM_ARG_SLOTS){
                        @offset.v=@curr_offset.add(@slot.mul(2n));
                        const @unit={kind:RegKind.Float,size:@component.size()};
                        const @cast_target=CastTarget.from(Uniform.new(@unit,@size));
                        @arg.cast_to(@cast_target);
                        return;
                    }
                    @arg.cast_to_and_pad_i32(Uniform.new(Reg.i64(),@size),@pad_i32);
                    break;
                }`),
    print(a3,`                case Float.F128:{
                    const @reg={kind:RegKind.Float,size:@layout.field(@cx,0).size};
                    @arg.cast_to_and_pad_i32(CastTarget.pair(@reg,@reg),@pad_i32);
                }
            }break;
            case Numeric.Int:switch(integer){`),
    print(a4,`                case Integer.I8:case Integer.I16:case Integer.I32:{
                    const @cast_target=CastTarget.fromReg({kind:RegKind.Integer,@size});
                    @arg.cast_to(CastTarget.with_attrs(@cast_target,ArgAttributes.from(ArgAttribute.InReg)));
                    break;
                }`),
    print(a5,`                case Integer.I64:case Integer.I128:{
                    const @cast_target=CastTarget.fromReg({kind:RegKind.Integer,@size});
                    @arg.cast_to(@cast_target);
                }
            }
        }`),
  ].join("\n");
}
function arbitrary(row:Row,base:Captures){
  const q=read(row,`FieldsShape::Arbitrary {..} => { let mut @last_offset = Size::ZERO; '@outer: for @i in
    @layout.fields.index_by_increasing_offset() { let @field = @layout.field(@cx, @i); let @offset =
    @layout.fields.offset(@i); if let BackendRepr::Scalar(@scalar) = @field.backend_repr { if
    @scalar.primitive() == Primitive::Float(Float::F64) { if @offset.is_aligned(@dl.f64_align) {
    assert!(@last_offset.is_aligned(@dl.f64_align)); for _ in 0..((@offset - @last_offset).bits() / 64) { if
    @prefix.try_push(Reg::i64()).is_err() { break '@outer; } } if @prefix.try_push(Reg::f64()).is_err() {
    break; } @last_offset = @offset + Reg::f64().size; } } } } }`,base);
  return print(q,`            case FieldsShape.Arbitrary:{
                let @last_offset=Size.ZERO;
                @outer:for(const @i of @layout.fields.index_by_increasing_offset()){
                    const @field=@layout.field(@cx,@i);
                    const @offset=@layout.fields.offset(@i);
                    if(@field.backend_repr.tag===BackendRepr.Scalar){
                        const @scalar=@field.backend_repr.data;
                        const primitive=@scalar.primitive();
                        if(primitive[0]==="Float"&&primitive[1]===Float.F64){
                            if(@offset.is_aligned(@dl.f64_align)){
                                assert(@last_offset.is_aligned(@dl.f64_align));
                                const end=@offset.sub(@last_offset).bits()/64n;
                                for(let j=0n;j<end;j++){
                                    if(!@prefix.try_push(Reg.i64()).ok)break @outer;
                                }
                                if(!@prefix.try_push(Reg.f64()).ok)break;
                                @last_offset=@offset.add(Reg.f64().size);
                            }
                        }
                    }
                }
            }`);
}
function argumentsLayout(row:Row,base:Captures){
  const q=read(row,`fn @arguments<'@lt, @Ty, @C>(@cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>, @offset: &mut Size) where @Ty:
    TyAbiInterface<'@lt, @C> + Copy, @C: HasDataLayout, { let @dl = @cx.data_layout(); let @size =
    @arg.layout.size; let mut @prefix = ArrayVec::new(); let @align = Ord::clamp(@arg.layout.align,
    @dl.i64_align, @dl.i128_align); let @pad_i32 = u8::from(!@offset.is_aligned(@align)); let @layout =
    @arg.layout.peel_transparent_wrappers_from_non_1zst(@cx); if !@layout.is_aggregate() { @extension(@arg,
    @@width); if let BackendRepr::Scalar(@scalar) = @layout.backend_repr { let kind =
    RegKind::from_primitive(@scalar.primitive()); @arg.cast_to_and_pad_i32(CastTarget::from(Reg { kind,
    @size }), @pad_i32); } } else if @layout.pass_indirectly_in_non_rustic_abis(@cx) { @arg.make_indirect();
    } else if let Some(@component) = @layout.complex_number(@cx) && !matches!(@component,
    Numeric::Float(Float::F16)) { let @slot = @dl.pointer_size(); let @curr_offset =
    @offset.align_to(@align); const @NUM_ARG_SLOTS: u64 = @@slots; match @component @@numeric } else if
    @arg.is_ignore() { if @pad_i32 > 0 { @arg.make_indirect_from_ignore(); } } else { match @layout.fields
    @@fields; let @rest_size = @size - Size::from_bytes(8) * @prefix.len() as u64;
    @arg.cast_to_and_pad_i32(CastTarget::prefixed(@prefix, Uniform::new(Reg::i64(), @rest_size)),
    @pad_i32,); } *@offset = @offset.align_to(@align) + @size.align_to(@align); }`,base);
  const arms=matchArms(inside(q.fields));
  need(arms.length===4,"layout shape arms");
  read(arms[0].pattern,"FieldsShape::Primitive");read(arms[0].value,"unreachable!()");
  read(arms[1].pattern,"FieldsShape::Array{..}");read(arms[1].value,"{@arg.make_indirect();}",q);
  read(arms[2].pattern,"FieldsShape::Union(_)");read(arms[2].value,"{}");
  const item=arms[3];
  return [print(q,`function @arguments<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout>(@cx:@C,@arg:ArgAbi<unknown,@Ty>,@offset:Mut<Size>){
    const @dl=@cx.data_layout();
    const @size=@arg.layout.size;
    const @prefix=new ArrayVec<Reg,8>(8);
    const @align=@arg.layout.align.clamp(@dl.i64_align,@dl.i128_align);
    const @pad_i32=Number(!@offset.v.is_aligned(@align));
    const @layout=@arg.layout.peel_transparent_wrappers_from_non_1zst(@cx);
    let @component:Option<Numeric>;
    if(!@layout.is_aggregate()){
        @extension(@arg,${number(q.width)});
        if(@layout.backend_repr.tag===BackendRepr.Scalar){
            const @scalar=@layout.backend_repr.data;
            const kind=RegKind.from_primitive(@scalar.primitive());
            @arg.cast_to_and_pad_i32(CastTarget.fromReg({kind,@size}),@pad_i32);
        }
    }else if(@layout.pass_indirectly_in_non_rustic_abis(@cx)){
        @arg.make_indirect();
    }else if((@component=@layout.complex_number(@cx))!==None&&
             !(@component.tag===Numeric.Float&&@component.data===Float.F16)){
        const @slot=@dl.pointer_size();
        const @curr_offset=@offset.v.align_to(@align);
        const @NUM_ARG_SLOTS:u64=${number(q.slots)};`),numeric(q.numeric,q),
    print(q,`    }else if(@arg.is_ignore()){
        if(@pad_i32>0){
            @arg.make_indirect_from_ignore();
        }
    }else{
        switch(@layout.fields.tag){
            case FieldsShape.Primitive:unreachable();
            case FieldsShape.Array:@arg.make_indirect();break;
            case FieldsShape.Union:break;`),arbitrary(item.tokens,q),
    print(q,`        }
        const @rest_size=@size.sub(Size.from_bytes(8).mul(BigInt(@prefix.len())));
        @arg.cast_to_and_pad_i32(
            CastTarget.prefixed(@prefix,Uniform.new(Reg.i64(),@rest_size)),
            @pad_i32,
        );
    }
    @offset.v=@offset.v.align_to(@align).add(@size.align_to(@align));
}`)].join("\n");
}
function receiver(row:Row,base:Captures){
  const q=read(row,`impl<'@lt, @Ty, @C> ComputeCallConv<'@lt, @Ty, @C> for @receiver where @Ty: TyAbiInterface<'@lt, @C> +
    Copy, @C: HasDataLayout, { fn new(@_cx: &@C, @_conv: CanonAbi, @_c_variadic: bool) -> Self { Self {
    @offset: Size::ZERO } } fn passes_zsts(&self) -> bool { true } fn compute_ret_abi(&mut self, @cx: &@C,
    @ret: &mut ArgAbi<'@lt, @Ty>) { if !@ret.is_ignore() && @ret.layout.is_sized() { @returns(@cx, @ret,
    &mut self.@offset); } } fn compute_arg_abi(&mut self, @cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>,
    @_is_vararg: bool) { if !@arg.layout.is_sized() { return; } @arguments(@cx, @arg, &mut self.@offset); } }`,base);
  return print(q,`export class @receiver<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout> extends ComputeCallConv<unknown,@Ty,@C>{
    private @offset=new Mut(Size.ZERO);
    static new<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout>(@_cx:@C,@_conv:CanonAbi,@_c_variadic:boolean){
        return new @receiver<@Ty,@C>();
    }
    passes_zsts():boolean{return true}
    compute_ret_abi(@cx:@C,@ret:ArgAbi<unknown,@Ty>){
        if(!@ret.is_ignore()&&@ret.layout.is_sized()){
            @returns(@cx,@ret,this.@offset);
        }
    }
    compute_arg_abi(@cx:@C,@arg:ArgAbi<unknown,@Ty>,@_is_vararg:boolean){
        if(!@arg.layout.is_sized()){
            return;
        }
        @arguments(@cx,@arg,this.@offset);
    }
}`);
}
function dependencies(ctx:RecordIndex){
  const s=ctx.scope;
  const root=definition(s,"ComputeCallConv","trait","rustc_target::callconv");
  const layout=definition(s,"TyAndLayout","struct","rustc_abi::layout::ty");
  const abi=definition(s,"Size","struct","rustc_abi");
  for(const id of ["ArgAbi","ArgExtension","CastTarget","Uniform"])definition(s,id,"struct",root.id);
  definition(s,"PassMode","enum",root.id);
  definition(s,"TyAbiInterface","trait",layout.id);
  for(const id of ["BackendRepr","Primitive","FieldsShape","Signedness","Integer","Float","Numeric"])
    definition(s,id,"enum",abi.id);
  definition(s,"HasDataLayout","trait",abi.id);
  definition(s,"Reg","struct",abi.id+"::callconv::reg");
  definition(s,"RegKind","enum",abi.id+"::callconv::reg");
  definition(s,"CanonAbi","enum",abi.id+"::canon_abi");
  for(const k of ["Some","None","Option","unreachable","Copy","Ord","Into","From","assert_eq","assert","matches"])
    need(s.prelude(k),"shadowed ABI prelude "+k);
  for(const key of ["u64","u8","bool"])need(s.primitive(key),"shadowed ABI primitive "+key);
  const vec=s.find(["ArrayVec"]),flags=s.find(["ArgAttribute"]);
  need(vec&&arrayVector(vec)&&flags?.owner.id===root.id+"::attr_impl"&&flags.name==="ArgAttribute","ABI dependencies");
  const graph=new ReceiverGraph(ctx,contract(s.find(["ComputeCallConv"])!));
  const plan=[...graph.sections.values()].flatMap(p=>[p.output().ts,p.shared?.output().ts]).join("\n");
  for(const text of ["offset_pair(a: Reg, offset_from_start: Size, b: Reg): CastTarget","ext(ext: ArgExtension): ArgAttributes",
    "index_by_increasing_offset(): ExactSizeIterator<usize>","public sub(this: Size, other: Size): Size",
    "class Align extends Ord<u8>","with_attrs(self: CastTarget, attrs: ArgAttributes)","from(value: ArgAttribute): ArgAttributes",
    "public cast_to_with_attrs<T extends Into<CastTarget>>(this: this, target: T, attrs: ArgAttributes)",
    "InReg:","prefix: ArrayVec<Reg, 8>","public has_trivial_abi","complex_number<C>","peel_transparent_wrappers_from_non_1zst",
    "pass_indirectly_in_non_rustic_abis","from_primitive(primitive: Primitive): RegKind"])
    need(plan.includes(text),"unverified ABI projection "+text);
  graph.publish();
}
export function offsetMachine(tokens:Row,open:(()=>RecordIndex)|undefined){
  if(!open||!["ArrayVec","ArgExtension","Numeric","ComputeCallConv","FieldsShape","try_push"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,`use arrayvec::ArrayVec; use rustc_abi::{ BackendRepr, CanonAbi, FieldsShape, Float, HasDataLayout,
    Integer, Numeric, Primitive, Reg, RegKind, Signedness, Size, TyAbiInterface, TyAndLayout, }; use
    crate::callconv::{ ArgAbi, ArgAttribute, ArgExtension, CastTarget, ComputeCallConv, PassMode, Uniform,
    };`))return;
  need(items.length===8,"offset machine items");
  const [pair,extend,gather,select,result,args,state,impl]=items.map(i=>i.body);
  const types=read(pair,`enum @pairType<'@lt, @Ty> { Single(TyAndLayout<'@lt, @Ty>), OffsetPair(TyAndLayout<'@lt, @Ty>, Size,
    TyAndLayout<'@lt, @Ty>), }`);
  const value=read(state,`pub(crate) struct @receiver { @offset: Size, }`);
  const names=Object.fromEntries(["extension","collect","choose","returns","arguments"].map((k,i)=>[k,[items[i+1].body[1]]]));
  const base={...names,receiver:value.receiver,pairType:types.pairType};
  distinct(Object.values(base).map(v=>v[0]).concat("Pair","Reg","Integer","Some","None","Size","Mut"));
  const body=[
    print(types,`enum @pairType {Single,OffsetPair}
class Pair<@Ty>{
    constructor(readonly tag:@pairType,readonly arg0:TyAndLayout<unknown,@Ty>,readonly offset?:Size,readonly arg1?:TyAndLayout<unknown,@Ty>){}
}`),
    extension(extend,base),collect(gather,base),choose(select,base),returns(result,base),
    argumentsLayout(args,base),"",receiver(impl,{...base,offset:value.offset}),
  ];
  dependencies(open());
  return [...header,`import {ArrayVec,Mut,Option,None,Some,assert,assert_eq,unreachable,u64} from "@rc2ts/compat";
import {BackendRepr,CanonAbi,FieldsShape,Float,HasDataLayout,Integer,Numeric,Primitive,Reg,RegKind,Signedness,Size,TyAbiInterface,TyAndLayout} from "@/rustc_abi";
import {ArgAbi,ArgAttribute,ArgAttributes,ArgExtension,CastTarget,ComputeCallConv,PassMode,Uniform} from ".";`,"",
    ...items.flatMap((item,i)=>[...item.docs,...item.comments,...body[i]?[body[i],""]:[]]),...footer].join("\n").trimEnd()+"\n";
}

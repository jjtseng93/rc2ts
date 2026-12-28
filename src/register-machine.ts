// Flatten scalar and aggregate layouts into a pair of register slots.
// Bounds and mutable slots are shared by independently named trait
// implementations. A pair keeps the offset of the second register.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {matchArms} from "./fragment";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {contextAccessors} from "./payload-context";
import {resolve,members} from "./receiver-types";
import {implementations} from "./receiver-inputs";
import {ReceiverGraph,contract} from "./receiver-contract";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";

function flatten(row:Row,base:Captures){
  const q=read(row,`fn @recurse<'@lt, @Ty, @C>(@cx: &@C, @arg_layout: &TyAndLayout<'@lt, @Ty>, @xlen: u64, @flen: u64,
    @field1_kind: &mut @pass, @field2_kind: &mut @pass, @offset_from_start: Size,) -> Result<(), @fail> where
    @Ty: TyAbiInterface<'@lt, @C> + Copy, { match @arg_layout.backend_repr @@cases Ok(()) }`,base);
  const arms=matchArms(inside(q.cases));
  const scalar=read(arms[0].pattern,"BackendRepr::Scalar(@scalar)",q);
  const groups=read(arms[0].value,"match @scalar.primitive() @@entries",scalar);
  const lines=[print(scalar,`function @recurse<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C>(
    @cx:@C,
    @arg_layout:TyAndLayout<unknown,@Ty>,
    @xlen:u64,
    @flen:u64,
    @field1_kind:Mut<Field>,
    @field2_kind:Mut<Field>,
    @offset_from_start:Size,
):Result<void,@fail>{
    const repr=@arg_layout.backend_repr;
    switch(repr.tag){
        case BackendRepr.Scalar:{
            const @scalar=repr.data;
            const $primitive:Primitive=@scalar.primitive();
            switch($primitive[0]){`)];
  const kinds=matchArms(inside(groups.entries));
  need(kinds.length===2,"primitive groups");
  for(const {pattern,value} of kinds){
    const fp=!!bind(pattern,"Primitive::Float(_)");
    if(!fp)read(pattern,"Primitive::Bool|Primitive::Int(..)|Primitive::Pointer(_)");
    const kind=fp?"Float":"Integer",width=fp?"@flen":"@xlen";
    const guard=fp?"_":"@pass::Float{..}";
    const store="@pass::"+kind+"{@offset_from_start,ty:Reg{kind:RegKind::"+kind+",size:@arg_layout.size},}";
    read(value,`{
      if @arg_layout.size.bits()>${width}{return Err(@fail);}
      match (*@field1_kind,*@field2_kind){
        (@pass::Unknown,_)=>{*@field1_kind=${store};}
        (${guard},@pass::Unknown)=>{*@field2_kind=${store};}
        _=>return Err(@fail),
      }
    }`,q);
    lines.push(print(q,`                ${fp?'case "Float"':'case "Bool":case "Int":case "Pointer"'}:{
                    if(@arg_layout.size.bits()>${width})return Err(new @fail());
                    if(@field1_kind.v.kind===@pass.Unknown){
                        @field1_kind.v=new Field(@pass.${kind},@offset_from_start,{kind:RegKind.${kind},size:@arg_layout.size});
                    }else if(${fp?"":"@field1_kind.v.kind===@pass.Float&&"}@field2_kind.v.kind===@pass.Unknown){
                        @field2_kind.v=new Field(@pass.${kind},@offset_from_start,{kind:RegKind.${kind},size:@arg_layout.size});
                    }else return Err(new @fail());
                    break;
                }`));
  }
  need(kinds[0].pattern[2]!==kinds[1].pattern[2],"duplicate scalar arm");
  lines.push("            }","            break;","        }");
  need(arms.length===3||arms.length===4,"backend representation");
  read(arms[1].pattern,arms.length===3?"BackendRepr::SimdVector{..}|BackendRepr::SimdScalableVector{..}":"BackendRepr::SimdVector{..}");
  read(arms[1].value,"{return Err(@fail);}",q);
  lines.push(print(q,"        case BackendRepr.SimdVector:"+(arms.length===3?"case BackendRepr.SimdScalableVector:":"")+"return Err(new @fail());"));
  if(arms.length===4){
    read(arms[2].pattern,"BackendRepr::SimdScalableVector{..}");
    const msg=stringToken(read(arms[2].value,"panic!(@@msg)").msg[0]);
    need(msg!==undefined&&!msg.includes("{"),"vector panic");
    lines.push("        case BackendRepr.SimdScalableVector:panic("+JSON.stringify(msg)+");");
  }
  const last=arms.at(-1)!;
  read(last.pattern,"BackendRepr::ScalarPair{..}|BackendRepr::Memory{..}");
  const fields=read(last.value,"match @arg_layout.fields @@shapes",q);
  lines.push("        case BackendRepr.ScalarPair:case BackendRepr.Memory:switch(@arg_layout.fields.tag){".replace("@arg_layout",q.arg_layout[0]));
  const seen=new Set<string>();
  for(const {pattern,value} of matchArms(inside(fields.shapes))){
    const name=pattern[2];
    need(!seen.has(name),"duplicate field arm");
    seen.add(name);
    switch(name){
      case "Primitive":{
        read(pattern,`FieldsShape::Primitive`);
        const x=read(value,`{ unreachable!("aggregates can't have \`FieldsShape::Primitive\`") }`,q);
        lines.push(print(x,`            case FieldsShape.Primitive:{
                unreachable("aggregates can't have \`FieldsShape::Primitive\`")
            }`));
        break;
      }
      case "Union":{
        read(pattern,`FieldsShape::Union(_)`);
        const x=read(value,`{ if !@arg_layout.is_zst() { if @arg_layout.is_transparent() { let @non_1zst_elem =
    @arg_layout.non_1zst_field(@cx).expect("not exactly one non-1-ZST field in non-ZST repr(transparent) union").1; return @recurse(@cx, &@non_1zst_elem, @xlen, @flen, @field1_kind, @field2_kind,
    @offset_from_start,); } return Err(@fail); } }`,q);
        lines.push(print(x,`            case FieldsShape.Union:{
                if(!@arg_layout.is_zst()){
                    if(@arg_layout.is_transparent()){
                        const pair=non_1zst_field(@arg_layout,@cx);
                        if(pair===None)panic("not exactly one non-1-ZST field in non-ZST repr(transparent) union");
                        const @non_1zst_elem=pair.second;
                        return @recurse(
                            @cx,
                            @non_1zst_elem,
                            @xlen,
                            @flen,
                            @field1_kind,
                            @field2_kind,
                            @offset_from_start,
                        );
                    }
                    return Err(new @fail());
                }
                break;
            }`));
        break;
      }
      case "Array":{
        read(pattern,`FieldsShape::Array { count, .. }`);
        const x=read(value,`{ for i in 0..count { let @elem_layout = @arg_layout.field(@cx, 0); @recurse(@cx, &@elem_layout, @xlen,
    @flen, @field1_kind, @field2_kind, @offset_from_start + @elem_layout.size * i,)?; } }`,q);
        lines.push(print(x,`            case FieldsShape.Array:{
                const count=BigInt(@arg_layout.fields.count());
                for(let i=0n;i<count;i++){
                    const @elem_layout=@arg_layout.field(@cx,0);
                    const r=@recurse(
                        @cx,
                        @elem_layout,
                        @xlen,
                        @flen,
                        @field1_kind,
                        @field2_kind,
                        @offset_from_start.add(@elem_layout.size.mul(i)),
                    );
                    if(!r.ok)return r;
                }
                break;
            }`));
        break;
      }
      case "Arbitrary":{
        read(pattern,`FieldsShape::Arbitrary { .. }`);
        const x=read(value,`{ match @arg_layout.variants { Variants::Multiple {..} => return Err(@fail), Variants::Single {..} |
    Variants::Empty => (), } for i in @arg_layout.fields.index_by_increasing_offset() { let field =
    @arg_layout.field(@cx, i); @recurse(@cx, &field, @xlen, @flen, @field1_kind, @field2_kind,
    @offset_from_start + @arg_layout.fields.offset(i),)?; } }`,q);
        lines.push(print(x,`            case FieldsShape.Arbitrary:{
                switch(@arg_layout.variants.kind){
                    case Variants.Multiple:return Err(new @fail());
                    case Variants.Single:case Variants.Empty:break;
                }
                for(const i of @arg_layout.fields.index_by_increasing_offset()){
                    const field=@arg_layout.field(@cx,i);
                    const r=@recurse(
                        @cx,
                        field,
                        @xlen,
                        @flen,
                        @field1_kind,
                        @field2_kind,
                        @offset_from_start.add(@arg_layout.fields.offset(i)),
                    );
                    if(!r.ok)return r;
                }
            }`));
        break;
      }
      default:throw SyntaxError("unsupported indexed field pattern");
    }
  }
  need(seen.size===4,"incomplete field shape");
  return [...lines,"        }","    }","    return Ok(undefined);","}"].join("\n");
}
function aggregate(row:Row,base:Captures){
  const q=read(row,`fn @aggregate<@Ty>(@arg: &ArgAbi<'_, @Ty>) -> bool { match @arg.layout.backend_repr {
    BackendRepr::SimdVector {..} => true, _ => @arg.layout.is_aggregate(), } }`,base);
  return print(q,`function @aggregate<@Ty>(@arg:ArgAbi<unknown,@Ty>):bool{
    switch(@arg.layout.backend_repr.tag){
        case BackendRepr.SimdVector:return true;
        default:return @arg.layout.is_aggregate();
    }
}`);
}
function select(row:Row,base:Captures){
  const q=read(row,`fn @choose<'@lt, @Ty, @C>(@cx: &@C, @arg: &TyAndLayout<'@lt, @Ty>, @xlen: u64, @flen: u64,) ->
    Option<@convKind> where @Ty: TyAbiInterface<'@lt, @C> + Copy, { let mut @field1_kind = @pass::Unknown;
    let mut @field2_kind = @pass::Unknown; if @recurse(@cx, @arg, @xlen, @flen, &mut @field1_kind, &mut
    @field2_kind, Size::ZERO,).is_err() { return None; } match (@field1_kind, @field2_kind) { (@pass::Integer
    { @offset_from_start,..} | @pass::Float { @offset_from_start,..}, _,) if @offset_from_start != Size::ZERO
    => { panic!("type {:?} has a first field with non-zero offset {offset_from_start:?}", @arg.ty) }
    (@pass::Integer { ty: @first_ty,..}, @pass::Float { @offset_from_start, ty: @second_ty },) =>
    Some(@convKind::MixedPair { @first_ty, @second_ty_offset_from_start: @offset_from_start, @second_ty, }),
    (@pass::Float { ty: @first_ty,..}, @pass::Integer { @offset_from_start, ty: @second_ty },) =>
    Some(@convKind::MixedPair { @first_ty, @second_ty_offset_from_start: @offset_from_start, @second_ty, }),
    (@pass::Float { ty: @first_ty,..}, @pass::Float { @offset_from_start, ty: @second_ty },) =>
    Some(@convKind::FloatPair { @first_ty, @second_ty_offset_from_start: @offset_from_start, @second_ty, }),
    (@pass::Float { ty,..}, @pass::Unknown) => Some(@convKind::Float(ty)), _ => None, } }`,base);
  return print(q,`function @choose<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C>(
    @cx:@C,@arg:TyAndLayout<unknown,@Ty>,@xlen:u64,@flen:u64,
):Option<Conv>{
    const @field1_kind:Mut<Field>={v:new Field(@pass.Unknown)};
    const @field2_kind:Mut<Field>={v:new Field(@pass.Unknown)};
    if(!@recurse(
        @cx,@arg,@xlen,@flen,@field1_kind,@field2_kind,Size.ZERO,
    ).ok){
        return None;
    }
    const a=@field1_kind.v,b=@field2_kind.v;
    if((a.kind===@pass.Integer||a.kind===@pass.Float)&&a.@offset_from_start!.bytes()!==Size.ZERO.bytes()){
        panic("type "+String(@arg.ty)+" has a first field with non-zero offset "+a.@offset_from_start!.bytes())
    }
    if(a.kind===@pass.Integer&&b.kind===@pass.Float){
        const {ty:@first_ty}=a,{@offset_from_start,ty:@second_ty}=b;
        return Some(new Conv(@convKind.MixedPair,@first_ty!,@offset_from_start,@second_ty));
    }
    if(a.kind===@pass.Float&&b.kind===@pass.Integer){
        const {ty:@first_ty}=a,{@offset_from_start,ty:@second_ty}=b;
        return Some(new Conv(@convKind.MixedPair,@first_ty!,@offset_from_start,@second_ty));
    }
    if(a.kind===@pass.Float&&b.kind===@pass.Float){
        const {ty:@first_ty}=a,{@offset_from_start,ty:@second_ty}=b;
        return Some(new Conv(@convKind.FloatPair,@first_ty!,@offset_from_start,@second_ty));
    }
    if(a.kind===@pass.Float&&b.kind===@pass.Unknown)return Some(new Conv(@convKind.Float,a.ty!));
    return None;
}`);
}
function extension(row:Row,base:Captures){
  const q=read(row,`fn @width<@Ty>(@arg: &mut ArgAbi<'_, @Ty>, @xlen: u64) { if let BackendRepr::Scalar(@scalar) =
    @arg.layout.backend_repr && let Primitive::Int(i, _) = @scalar.primitive() && i.size().bits() == 32 &&
    @xlen > 32 && let PassMode::Direct(ref mut @attrs) = @arg.mode { @attrs.ext(ArgExtension { signedness:
    Signedness::Signed, with_assumption: true }); return; } @arg.extend_integer_width_to(@xlen); }`,base);
  return print(q,`function @width<@Ty>(@arg:ArgAbi<unknown,@Ty>,@xlen:u64){
    const repr=@arg.layout.backend_repr;
    if(repr.tag===BackendRepr.Scalar){
        const @scalar=repr.data;
        const i=@scalar.primitive();
        if(i[0]==="Int"&&i[1]===Integer.I32&&@xlen>32n&&@arg.mode.PassMode===PassMode.Direct){
            const @attrs=@arg.mode.Direct;
            @attrs.ext({signedness:Signedness.Signed,with_assumption:true} satisfies ArgExtension);
            return;
        }
    }
    @arg.extend_integer_width_to(@xlen);
}`);
}
function rustAbi(row:Row,base:Captures){
  const q=read(row,`pub(crate) fn @rust<'@lt, @Ty, @C>(@cx: &@C, @fn_abi: &mut FnAbi<'@lt, @Ty>) where @Ty:
    TyAbiInterface<'@lt, @C> + Copy, @C: HasDataLayout + HasTargetSpec, { let @bits =
    @cx.data_layout().pointer_size().bits(); for @arg in @fn_abi.args.iter_mut() { if @arg.is_ignore() {
    continue; } @width(@arg, @bits); } }`,base);
  return print(q,`export function @rust<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout&HasTargetSpec>(@cx:@C,@fn_abi:FnAbi<unknown,@Ty>){
    const @bits=@cx.data_layout().pointer_size().bits();
    for(const @arg of @fn_abi.args){
        if(@arg.is_ignore()){
            continue;
        }
        @width(@arg,@bits);
    }
}`);
}
// The same three cases work for results and for an argument with
// separate register budgets. Each guarded case debits before casting.
function casts(body:Row,base:Captures,guarded:boolean){
  const arms=matchArms(inside(body));
  if(guarded){
    const last=arms.pop();
    need(!!last,"missing fallback");
    read(last.pattern,"_");read(last.value,"()");
  }
  const used=new Set<string>();
  const code=arms.map(({pattern,value})=>{
    const tag=pattern[guarded?4:2];
    need(!used.has(tag),"duplicate FP conversion");
    used.add(tag);
    const pair=tag==="MixedPair"||tag==="FloatPair";
    need(pair||tag==="Float","invalid FP conversion");
    const variant=pair?"@convKind::"+tag+"{@first_ty,@second_ty_offset_from_start,@second_ty}":"@convKind::Float(@f)";
    const n=tag==="FloatPair"?"2":"1",mixed=tag==="MixedPair";
    const head=guarded?"Some("+variant+")if *@avail_fprs>="+n+(mixed?"&&*@avail_gprs>=1":""):variant;
    const q=read(pattern,head,base);
    const cast=pair?"CastTarget::offset_pair(@first_ty,@second_ty_offset_from_start,@second_ty,)":"@f";
    const debit=guarded?(mixed?"*@avail_gprs-=1;":"")+"*@avail_fprs-="+n+";":"";
    read(value,"{"+debit+"@arg.cast_to("+cast+");"+(guarded?"return;":"")+"}",q);
    const guard=guarded?"if(@avail_fprs.v>="+n+"n"+(mixed?"&&@avail_gprs.v>=1n":"")+")":"";
    const recv=guarded?"$conv":"@conv";
    const decl=pair?"{ @first_ty, @second_ty_offset_from_start, @second_ty }="+recv:"@f="+recv+".first_ty";
    const lines=["            case @convKind."+tag+":"+guard+"{","                const "+decl+";"];
    if(guarded){
      if(mixed)lines.push("                @avail_gprs.v-=1n;");
      lines.push("                @avail_fprs.v-="+n+"n;");
    }
    const arg=pair?"CastTarget.offset_pair(@first_ty,@second_ty_offset_from_start!,@second_ty!)":"@f";
    lines.push("                @arg.cast_to("+arg+");",guarded?"                return;":"                break;",guarded?"            }break;":"            }");
    return print(q,lines.join("\n"));
  });
  need(used.size===3,"missing FP conversion");
  return code.join("\n");
}
function classifyResult(row:Row,base:Captures){
  const q=read(row,`fn @returns<'@lt, @Ty, @C>(@cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>, @xlen: u64, @flen: u64) -> bool where
    @Ty: TyAbiInterface<'@lt, @C> + Copy, { if !@arg.layout.is_sized() { return false; } if let Some(@conv) =
    @choose(@cx, &@arg.layout, @xlen, @flen) { match @conv @@cases return false; } let @total =
    @arg.layout.size; if @total.bits() > 2 * @xlen { if @aggregate(@arg) { @arg.make_indirect(); } return
    true; } let @xlen_reg = match @xlen { 32 => Reg::i32(), 64 => Reg::i64(), _ => unreachable!("Unsupported XLEN: {}", @xlen), }; if @aggregate(@arg) { if @total.bits() <= @xlen { @arg.cast_to(@xlen_reg); } else {
    @arg.cast_to(Uniform::new(@xlen_reg, Size::from_bits(@xlen * 2))); } return false; } @width(@arg, @xlen);
    false }`,base);
  return [print(q,`function @returns<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C>(@cx:@C,@arg:ArgAbi<unknown,@Ty>,@xlen:u64,@flen:u64):bool{
    if(!@arg.layout.is_sized()){
        return false;
    }
    const @conv=@choose(@cx,@arg.layout,@xlen,@flen);
    if(@conv!==None){
        switch(@conv.kind){`),casts(q.cases,q,false),print(q,`        }
        return false;
    }
    const @total=@arg.layout.size;
    if(@total.bits()>2n*@xlen){
        if(@aggregate(@arg)){
            @arg.make_indirect();
        }
        return true;
    }
    const @xlen_reg=@xlen===32n?Reg.i32():@xlen===64n?Reg.i64():unreachable("Unsupported XLEN: "+@xlen);
    if(@aggregate(@arg)){
        if(@total.bits()<=@xlen){
            @arg.cast_to(@xlen_reg);
        }else{
            @arg.cast_to(Uniform.new(@xlen_reg,Size.from_bits(@xlen*2n)));
        }
        return false;
    }
    @width(@arg,@xlen);
    return false;
}`)].join("\n");
}
function classifyArgs(row:Row,base:Captures){
  const q=read(row,`fn @arguments<'@lt, @Ty, @C>(@cx: &@C, @arg: &mut ArgAbi<'@lt, @Ty>, @xlen: u64, @flen: u64, @is_vararg:
    bool, @avail_gprs: &mut u64, @avail_fprs: &mut u64,) where @Ty: TyAbiInterface<'@lt, @C> + Copy, { if
    !@arg.layout.is_sized() { return; } if @arg.layout.pass_indirectly_in_non_rustic_abis(@cx) {
    @arg.make_indirect(); *@avail_gprs = (*@avail_gprs).saturating_sub(1); return; } if !@is_vararg { match
    @choose(@cx, &@arg.layout, @xlen, @flen) @@cases } let @total = @arg.layout.size; let @align =
    @arg.layout.align.bits(); if @total.bits() > 2 * @xlen { if @aggregate(@arg) { @arg.make_indirect(); } if
    *@avail_gprs >= 1 { *@avail_gprs -= 1; } return; } let @double_xlen_reg = match @xlen { 32 => Reg::i64(),
    64 => Reg::i128(), _ => unreachable!("Unsupported XLEN: {}", @xlen), }; let @xlen_reg = match @xlen { 32
    => Reg::i32(), 64 => Reg::i64(), _ => unreachable!("Unsupported XLEN: {}", @xlen), }; if @total.bits() >
    @xlen { let @align_regs = @align > @xlen; if @aggregate(@arg) { @arg.cast_to(Uniform::new(if @align_regs
    { @double_xlen_reg } else { @xlen_reg }, Size::from_bits(@xlen * 2),)); } if @align_regs && @is_vararg {
    *@avail_gprs -= *@avail_gprs % 2; } if *@avail_gprs >= 2 { *@avail_gprs -= 2; } else { *@avail_gprs = 0;
    } return; } else if @aggregate(@arg) { @arg.cast_to(@xlen_reg); if *@avail_gprs >= 1 { *@avail_gprs -= 1;
    } return; } if *@avail_gprs >= 1 { @width(@arg, @xlen); *@avail_gprs -= 1; } }`,base);
  return [print(q,`function @arguments<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C>(
    @cx:@C,@arg:ArgAbi<unknown,@Ty>,@xlen:u64,@flen:u64,@is_vararg:bool,
    @avail_gprs:MutU64,@avail_fprs:MutU64,
){
    if(!@arg.layout.is_sized()){
        return;
    }
    if(@arg.layout.pass_indirectly_in_non_rustic_abis(@cx)){
        @arg.make_indirect();
        @avail_gprs.v=@avail_gprs.saturating_sub(1n);
        return;
    }
    if(!@is_vararg){
        const $conv=@choose(@cx,@arg.layout,@xlen,@flen);
        switch($conv?.kind){`),casts(q.cases,q,true),print(q,`        }
    }
    const @total=@arg.layout.size;
    const @align=@arg.layout.align.bits();
    if(@total.bits()>2n*@xlen){
        if(@aggregate(@arg)){
            @arg.make_indirect();
        }
        if(@avail_gprs.v>=1n){
            @avail_gprs.v-=1n;
        }
        return;
    }
    const @double_xlen_reg=@xlen===32n?Reg.i64():@xlen===64n?Reg.i128():unreachable("Unsupported XLEN: "+@xlen);
    const @xlen_reg=@xlen===32n?Reg.i32():@xlen===64n?Reg.i64():unreachable("Unsupported XLEN: "+@xlen);
    if(@total.bits()>@xlen){
        const @align_regs=@align>@xlen;
        if(@aggregate(@arg)){
            @arg.cast_to(Uniform.new(@align_regs?@double_xlen_reg:@xlen_reg,Size.from_bits(@xlen*2n)));
        }
        if(@align_regs&&@is_vararg){
            @avail_gprs.v-=@avail_gprs.v%2n;
        }
        if(@avail_gprs.v>=2n){
            @avail_gprs.v-=2n;
        }else{
            @avail_gprs.v=0n;
        }
        return;
    }else if(@aggregate(@arg)){
        @arg.cast_to(@xlen_reg);
        if(@avail_gprs.v>=1n){
            @avail_gprs.v-=1n;
        }
        return;
    }
    if(@avail_gprs.v>=1n){
        @width(@arg,@xlen);
        @avail_gprs.v-=1n;
    }
}`)].join("\n");
}
function machine(row:Row,base:Captures,checked:boolean){
  const float=`let @flen = match &@cx.target_spec().llvm_abiname { LlvmAbi::Ilp32f | LlvmAbi::Lp64f => 32,
    LlvmAbi::Ilp32d | LlvmAbi::Lp64d => 64, _ => 0, };`;
  const integer=`let @xlen = @cx.data_layout().pointer_size().bits();`;
  const prefix=`impl<'@lt, @Ty, @C> ComputeCallConv<'@lt, @Ty, @C> for @receiver where @Ty: TyAbiInterface<'@lt, @C> +
    Copy, @C: HasDataLayout + HasTargetSpec, { fn new(@cx: &@C, @_conv: CanonAbi, @_c_variadic: bool) -> Self
    {`;
  const tail=`let @avail_gprs = @@gprs; let @avail_fprs = @@fprs; Self { @flen, @xlen, @avail_gprs, @avail_fprs } } fn
    compute_ret_abi(&mut self, @cx: &@C, @ret: &mut ArgAbi<'@lt, @Ty>) { if @returns(@cx, @ret, self.@xlen,
    self.@flen) { self.@avail_gprs -= 1; } } fn compute_arg_abi(&mut self, @cx: &@C, @arg: &mut ArgAbi<'@lt,
    @Ty>, @is_vararg: bool) { @arguments(@cx, @arg, self.@xlen, self.@flen, @is_vararg, &mut
    self.@avail_gprs, &mut self.@avail_fprs,); } }`;
  const wide=bind(row,prefix+float+integer+tail,base);
  const q=wide??read(row,prefix+integer+float+tail.replace("Self { @flen, @xlen,","Self { @xlen, @flen,"),base);
  const width=print(q,`        const @xlen=@cx.data_layout().pointer_size().bits();`);
  const switcher=print(q,`        let @flen;
        switch(@cx.target_spec().options.llvm_abiname){
            case LlvmAbi.Ilp32f:case LlvmAbi.Lp64f:@flen=32n;break;
            case LlvmAbi.Ilp32d:case LlvmAbi.Lp64d:@flen=64n;break;
            default:@flen=0n;
        }`);
  const counts=["gprs","fprs"].map(k=>{
    const v=q[k][0];
    need(/^([0-9]|[1-9][0-9]*)$/.test(v)&&BigInt(v)<1n<<64n,"register capacity");
    return v+"n,"+checked;
  });
  const order=wide?"@flen,@xlen":"@xlen,@flen";
  const slots=order.split(",").map(name=>"        private readonly "+name+":u64,").join("\n");
  return [print(q,`export class @receiver<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout&HasTargetSpec> extends ComputeCallConv<unknown,@Ty,@C>{
    private constructor(
${slots}
        private readonly @avail_gprs:MutU64,
        private readonly @avail_fprs:MutU64,
    ){super()}
    static new<@Ty extends TyAbiInterface<unknown,@C,@Ty>,@C extends HasDataLayout&HasTargetSpec>(@cx:@C,@_conv:CanonAbi,@_c_variadic:bool){`),...wide?[switcher,width]:[width,switcher],print(q,`        const @avail_gprs=new MutU64(${counts[0]});
        const @avail_fprs=new MutU64(${counts[1]});
        return new @receiver<@Ty,@C>(${order},@avail_gprs,@avail_fprs);
    }
    compute_ret_abi(@cx:@C,@ret:ArgAbi<unknown,@Ty>){
        if(@returns(@cx,@ret,this.@xlen,this.@flen)){
            this.@avail_gprs.v-=1n;
        }
    }
    compute_arg_abi(@cx:@C,@arg:ArgAbi<unknown,@Ty>,@is_vararg:bool){
        @arguments(@cx,@arg,this.@xlen,this.@flen,@is_vararg,this.@avail_gprs,this.@avail_fprs);
    }
}`)].join("\n");
}
function dependencies(ctx:RecordIndex){
  const s=ctx.scope;
  const root=definition(s,"ComputeCallConv","trait","rustc_target::callconv");
  const layout=definition(s,"TyAndLayout","struct","rustc_abi::layout::ty");
  const abi=definition(s,"Size","struct","rustc_abi");
  for(const id of ["ArgAbi","ArgExtension","CastTarget","FnAbi","Uniform"])definition(s,id,"struct",root.id);
  definition(s,"PassMode","enum",root.id);
  definition(s,"TyAbiInterface","trait",layout.id);
  for(const id of ["BackendRepr","Primitive","Variants","FieldsShape","Signedness"])definition(s,id,"enum",abi.id);
  definition(s,"HasDataLayout","trait",abi.id);
  definition(s,"Reg","struct",abi.id+"::callconv::reg");
  definition(s,"RegKind","enum",abi.id+"::callconv::reg");
  definition(s,"CanonAbi","enum",abi.id+"::canon_abi");
  definition(s,"HasTargetSpec","trait","rustc_target::spec");
  definition(s,"LlvmAbi","enum","rustc_target::spec");
  for(const k of ["Ok","Err","Some","None","Option","Result","panic","unreachable","Copy","Clone"])
    need(s.prelude(k),"shadowed ABI prelude "+k);
  // The constant-width test reduces to the corresponding discriminant
  // only when every Integer size is known.
  const integer=abi.find(["Integer"]);
  need(integer?.owner===abi&&integer.kind==="enum","ABI integer provider");
  const sizes=[...implementations(integer)].flatMap(({row,open,trait})=>trait.length?[]:[...members(row,open)])
    .filter(d=>d.row[d.start+1]==="size");
  need(sizes.length===1&&sizes[0].vis==="pub","ABI integer width");
  read(sizes[0].row.slice(sizes[0].start),`fn size(self)->Size{use Integer::*; match self{
    I8=>Size::from_bytes(1),I16=>Size::from_bytes(2),I32=>Size::from_bytes(4),
    I64=>Size::from_bytes(8),I128=>Size::from_bytes(16),}}`);
  signature(abi,"FieldsShape::Array{count,..}=>count.try_into().unwrap(),");
  const graph=new ReceiverGraph(ctx,contract(s.find(["ComputeCallConv"])!));
  graph.accessors=contextAccessors(graph,new Map([["C",resolve(s,["HasTargetSpec"],new Map())]]));
  const plan=[...graph.sections.values()].map(p=>p.output().ts).join("\n");
  for(const text of ["offset_pair(a: Reg, offset_from_start: Size, b: Reg): CastTarget","ext(ext: ArgExtension): ArgAttributes",
    "index_by_increasing_offset(): ExactSizeIterator<usize>","export function non_1zst_field","export const LlvmAbi",
    "Ilp32f:","Lp64f:","Ilp32d:","Lp64d:","public llvm_abiname: LlvmAbi","pass_indirectly_in_non_rustic_abis"])
    need(plan.includes(text),"unverified ABI projection "+text);
  graph.publish();
}

export function registerMachine(tokens:Row,open:(()=>RecordIndex)|undefined,checked:boolean){
  if(!open||!["ArgExtension","enum","TyAndLayout","ComputeCallConv","FieldsShape","LlvmAbi"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,`use rustc_abi::{ BackendRepr, CanonAbi, FieldsShape, HasDataLayout, Primitive, Reg, RegKind, Signedness,
    Size, TyAbiInterface, TyAndLayout, Variants, }; use crate::callconv::{ ArgAbi, ArgExtension, CastTarget,
    ComputeCallConv, FnAbi, PassMode, Uniform, }; use crate::spec::{HasTargetSpec, LlvmAbi};`))return;
  need(items.length===12,"register machine items");
  const rows=items.map(i=>i.body);
  const [pass,conv,fail,agg,helper,selectFn,result,args,width,fields,impl,rust]=rows;
  const a=read(pass,`#[derive(Copy, Clone)] enum @pass { Float { @offset_from_start: Size, ty: Reg }, Integer {
    @offset_from_start: Size, ty: Reg }, Unknown, }`);
  const b=read(conv,`#[derive(Copy, Clone)] enum @convKind { FloatPair { @first_ty: Reg, @second_ty_offset_from_start: Size,
    @second_ty: Reg }, Float(Reg), MixedPair { @first_ty: Reg, @second_ty_offset_from_start: Size,
    @second_ty: Reg }, }`,a);
  const c=read(fail,`#[derive(Copy, Clone)] struct @fail;`,b);
  // Some receivers obtain the integer width before querying the float ABI.
  const first=impl.indexOf("data_layout")<impl.indexOf("target_spec");
  const fieldsOrder=first?"@xlen:u64,@flen:u64,":"@flen:u64,@xlen:u64,";
  const d=read(fields,"pub(crate) struct @receiver{"+fieldsOrder+"@avail_gprs:u64,@avail_fprs:u64,}",c);
  const names=Object.fromEntries(["aggregate","recurse","choose","returns","arguments","width","rust"].map((k,i)=>{
    const row=rows[i===6?11:i+3];
    return [k,[row[row.indexOf("fn")+1]]];
  }));
  const base={...d,...names};
  distinct(Object.values(base).map(v=>v[0]).concat("Field","Conv","repr","pair","MutU64","Some","Err","Ok","Reg","None"));

  const body=[
    print(base,`enum @pass { Float,Integer,Unknown }
class Field {
    constructor(readonly kind:@pass,readonly @offset_from_start?:Size,readonly ty?:Reg){}
}`),
    print(base,`enum @convKind { FloatPair,Float,MixedPair }
class Conv {
    constructor(readonly kind:@convKind,readonly @first_ty:Reg,readonly @second_ty_offset_from_start?:Size,readonly @second_ty?:Reg){}
}`),
    print(base,`class @fail{}`),
    aggregate(agg,base),flatten(helper,base),select(selectFn,base),classifyResult(result,base),classifyArgs(args,base),
    extension(width,base),"",machine(impl,base,checked),rustAbi(rust,base),
  ];
  dependencies(open());
  return [...header,`import {non_1zst_field} from "@/rustc_abi/layout/ty";
import {BackendRepr,CanonAbi,FieldsShape,HasDataLayout,Primitive,Reg,RegKind,Signedness,Size,TyAbiInterface,Variants,Integer,TyAndLayout} from "@/rustc_abi";
import {ArgAbi,FnAbi,ArgExtension,CastTarget,ComputeCallConv,PassMode,Uniform} from ".";
import {HasTargetSpec,LlvmAbi} from "@/rustc_target/spec";

import {bool,u64,Option,Some,None,Result,Ok,Err,Mut,MutU64,panic,unreachable} from "@rc2ts/compat";`,"",
    ...items.flatMap((item,i)=>[...item.docs,...item.comments,...body[i]?[body[i],""]:[]]),...footer].join("\n").trimEnd()+"\n";
}

import {basename} from "node:path";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signatureInputs} from "./signature-inputs";
import {encodingEnum} from "./tagged-encoding";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  return {a:read(t,`pub trait @Source<'@lt>: Sized {
    fn @inputFn(self, tcx: TyCtxt<'@lt>) -> Option<@Input<'@lt>>;
}
impl<'@lt> @Source<'@lt> for Ty<'@lt> {
    fn @inputFn(self, tcx: TyCtxt<'@lt>) -> Option<@Input<'@lt>> {
        let ty = @extract(tcx, self)?;
        match ty.kind() {
            ty::FnPtr(sig, header) => {
                let sig = sig.skip_binder();
                Some(@Input::@fromTys(sig, &header))
            }
            ty::FnDef(def_id, args) => {
                let sig = tcx.fn_sig(def_id).instantiate(tcx, args.skip_binder()).skip_binder();
                Some(@Input::@fromSig(sig))
            }
            _ => None,
        }
    }
}
impl<'@lt> @Source<'@lt> for Instance<'@lt> {
    fn @inputFn(self, tcx: TyCtxt<'@lt>) -> Option<@Input<'@lt>> {
        let sig = tcx
            .instantiate_and_normalize_erasing_regions(
                self.args,
                ty::TypingEnv::fully_monomorphized(),
                tcx.fn_sig(self.def_id()),
            )
            .skip_binder();
        Some(@Input::@fromSig(sig))
    }
}
impl<'@lt> @Source<'@lt> for ty::FnSig<'@lt> {
    fn @inputFn(self, _: TyCtxt<'@lt>) -> Option<@Input<'@lt>> {
        Some(@Input::@fromSig(self))
    }
}
pub fn @compute<'@lt, S>(
    tcx: TyCtxt<'@lt>,
    source: S,
) -> Option<u16>
where
    S: @Source<'@lt>,
{
    let input = source.@inputFn(tcx)?;
    Some(@hashFn(tcx, &input))
}
pub fn @clone<'@lt, S>(
    tcx: TyCtxt<'@lt>,
    mut schema: Option<PointerAuthSchema>,
    source: S,
) -> Option<PointerAuthSchema>
where
    S: @Source<'@lt>,
{
    if let Some(ref mut s) = schema {
        if let Some(disc) = @compute(tcx, source) {
            s.constant_discriminator = disc;
        }
    }
    schema
}
#[derive(Debug)]
pub struct @Input<'@lt> {
    inputs: &'@lt [Ty<'@lt>],
    output: Ty<'@lt>,
    abi: ExternAbi,
    c_variadic: bool,
}
impl<'@lt> @Input<'@lt> {
    fn @fromSig(sig: ty::FnSig<'@lt>) -> Self {
        @Input {
            inputs: sig.inputs(),
            output: sig.output(),
            abi: sig.abi(),
            c_variadic: sig.c_variadic(),
        }
    }
    fn @fromTys(sig: ty::FnSigTys<TyCtxt<'@lt>>, header: &ty::FnHeader<TyCtxt<'@lt>>) -> Self {
        @Input {
            inputs: sig.inputs(),
            output: sig.output(),
            abi: header.abi(),
            c_variadic: header.c_variadic(),
        }
    }
}
fn @extract<'@lt>(tcx: TyCtxt<'@lt>, mut ty: Ty<'@lt>) -> Option<Ty<'@lt>> {
    ty = tcx.normalize_erasing_regions(ty::TypingEnv::fully_monomorphized(), Unnormalized::new(ty));
    loop {
        match ty.kind() {
            ty::Adt(def, args) if tcx.lang_items().option_type() == Some(def.did()) => {
                ty = args.type_at(0);
                continue;
            }
            ty::FnPtr(..) | ty::FnDef(..) => {
                return Some(ty);
            }
            _ => return None,
        }
    }
}
fn @hashFn<'@lt>(
    tcx: TyCtxt<'@lt>,
    input: &@Input<'@lt>,
) -> u16 {
    if !matches!(input.abi, ExternAbi::C { .. } | ExternAbi::System { .. }) {
        return 0;
    }
    let mut enc = @Encoder::new();
    enc.push(@@unit0);
    @encode(&mut enc, tcx, input.output);
    for &arg in input.inputs {
        @encode(&mut enc, tcx, arg);
    }
    if input.c_variadic {
        enc.push(@@unit1);
    }
    enc.push(@@unit2);
    enc.finish()
}
#[derive(Debug)]
enum @DiscType<'@lt> @@payload
fn @canonical<'@lt>(tcx: TyCtxt<'@lt>, ty: Ty<'@lt>) -> Ty<'@lt> {
    if let ty::Adt(def, args) = ty.kind()
        && tcx.is_diagnostic_item(sym::@symbol, def.did())
    {
        let inner = args.type_at(0);
        match inner.kind() {
            ty::FnPtr(..) | ty::RawPtr(..) => return inner,
            _ => {}
        }
    }
    ty
}
fn @classify<'@lt>(tcx: TyCtxt<'@lt>, ty: Ty<'@lt>) -> @DiscType<'@lt> {
    let ty = @canonical(tcx, ty);
    match ty.kind() {
        _ if ty.is_unit() => @DiscType::@dVoid,
        ty::Bool => @DiscType::@dBool,
        ty::Char => @DiscType::@dChar,
        ty::Int(_) | ty::Uint(_) => @DiscType::@dInt,
        ty::Float(f) => @DiscType::@dFloat(f),
        ty::RawPtr(..) | ty::Ref(..) | ty::FnPtr(..) | ty::Dynamic(..) | ty::Slice(_) | ty::Str => {
            @DiscType::@dPointer
        }
        ty::Array(elem, _) => @DiscType::@dArray { elem },
        ty::Adt(def, _) if def.is_enum() => @DiscType::@dEnumLikeInt,
        ty::Adt(def, _) if def.repr().simd() => {
            let input = ty::PseudoCanonicalInput {
                typing_env: ty::TypingEnv::fully_monomorphized(),
                value: ty,
            };
            let Ok(layout) = tcx.layout_of(input) else {
                tcx.dcx().delayed_bug(@@failure);
                return @DiscType::@dOpaque;
            };
            let bytes = layout.size.bytes();
            @DiscType::@dVector { bytes }
        }
        ty::Adt(def, _) => {
            let name = tcx.item_name(def.did()).to_string();
            @DiscType::@dAdtName(name)
        }
        ty::Foreign(_) => @DiscType::@dOpaque,
        _ => @DiscType::@dOpaque,
    }
}
struct @Encoder {
    buf: Vec<u8>,
}
impl @Encoder {
    fn new() -> Self {
        Self { buf: Vec::new() }
    }
    fn push(&mut self, b: u8) {
        self.buf.push(b);
    }
    fn push_str(&mut self, s: &str) {
        self.buf.extend_from_slice(s.as_bytes());
    }
    fn finish(&self) -> u16 {
        llvm_pointer_auth_stable_siphash(&self.buf)
    }
}
fn @encode<'@lt>(enc: &mut @Encoder, tcx: TyCtxt<'@lt>, ty: Ty<'@lt>) {
    let cty = @classify(tcx, ty);
    match cty {
        @DiscType::@dBool | @DiscType::@dChar | @DiscType::@dInt => enc.push(@@unit3),
        @DiscType::@dFloat(f) => match f.bit_width() {
            16 => enc.push_str(@@floatCode),
            32 => enc.push(@@unit4),
            64 => enc.push(@@unit5),
            128 => enc.push(@@unit6),
            _ => enc.push(@@unit7),
        },
        @DiscType::@dVoid => enc.push(@@unit8),
        @DiscType::@dPointer => enc.push(@@unit9),
        @DiscType::@dArray { elem } => {
            enc.push(@@unit10);
            @encode(enc, tcx, elem);
        }
        @DiscType::@dEnumLikeInt => enc.push(@@unit11),
        @DiscType::@dAdtName(name) => {
            enc.push_str(&name.len().to_string());
            enc.push_str(&name);
        }
        @DiscType::@dOpaque => enc.push(@@unit12),
        @DiscType::@dVector { bytes } => {
            enc.push_str(@@simdCode);
            enc.push_str(&bytes.to_string());
        }
    }
}`)};
}

export function signatureEncoding(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["ExternAbi","PointerAuthSchema","llvm_pointer_auth_stable_siphash","push_str"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  const {declaration,api,tag}=encodingEnum(a);
  distinct([...d.uses.map(u=>u.local),a.Source[0],a.Input[0],a.DiscType[0],a.Encoder[0],a.compute[0],a.clone[0],a.extract[0],a.hashFn[0],a.canonical[0],a.classify[0],a.encode[0],
    tag,"Enum","FromTy","FromInstance","FromFnSig","b","matches","as_bytes","Option","Some","None","Vec","u8","u16","u64",
    "schema","enc","cty","k","ty_","input","args","sig","tcx","self","source","disc","header","def","bytes","name","layout"]);
  distinct([a.fromSig[0],a.fromTys[0]]);
  const hash=signatureInputs(ctx,d,api,a.symbol[0]);
  const byte=(key:string)=>{
    const t=a[key][0];
    need(/^b'[ -~]'$/.test(t)&&!t.includes("\\"),"ASCII byte code");
    return t.slice(1);
  };
  const literal=(key:string)=>{
    const t=a[key][0];
    need(/^"[^"\\]*"$/.test(t),"encoding string");
    return t;
  };
  // Narrow each implementation at dispatch. The generic fallback keeps
  // the trait open to other source implementations supplied by callers.
  return emit`${notes(0,"use")}import {ExternAbi,ty,Instance,Ty,TyCtxt,Unnormalized,PointerAuthSchema,sym,Option,Some,None,Vec,u8,u16,u64,b,matches,@DiscType,Enum,${tag},as_bytes} from "./${basename(ctx.scope.file,".rs")}.inputs"
import {llvm_pointer_auth_stable_siphash} from "${hash}"
${notes(0,"trait","Source")}export interface @Source {
    @inputFn(tcx:TyCtxt):Option<@Input>
}
${notes(0,"impl")}export class FromTy implements @Source {
    constructor(readonly self:Ty){}
    @inputFn(tcx:TyCtxt):Option<@Input>{
        let ty_=@extract(tcx,this.self)
        if(ty_===None)return None
        let k=ty_.kind()
        switch(k.tag){
            case ty.FnPtr:{
                let sig=k.sig.skip_binder()
                return Some(@Input.@fromTys(sig,k.header))
            }
            case ty.FnDef:{
                let sig=tcx.fn_sig(k.def_id).instantiate(tcx,k.bound.skip_binder()).skip_binder()
                return Some(@Input.@fromSig(sig))
            }
            default:return None
        }
    }
}
${notes(0,"impl")}export class FromInstance implements @Source {
    constructor(readonly self:Instance){}
    @inputFn(tcx:TyCtxt):Option<@Input>{
        let sig=tcx.instantiate_and_normalize_erasing_regions(
            this.self.args,ty.TypingEnv.fully_monomorphized(),tcx.fn_sig(this.self.def_id())
        ).skip_binder()
        return Some(@Input.@fromSig(sig))
    }
}
${notes(0,"impl")}export class FromFnSig implements @Source {
    constructor(readonly self:ty.FnSig){}
    @inputFn(_:TyCtxt):Option<@Input>{
        return Some(@Input.@fromSig(this.self))
    }
}
${notes(0,"fn","compute")}export function @compute<S extends @Source>(
    tcx:TyCtxt,source:S
):Option<u16>{
    let input=source instanceof FromTy?source.@inputFn(tcx):source instanceof FromInstance?source.@inputFn(tcx):source.@inputFn(tcx)
    if(input===None)return None
    return Some(@hashFn(tcx,input))
}
${notes(0,"fn","clone")}export function @clone<S extends @Source>(
    tcx:TyCtxt,schema:Option<PointerAuthSchema>,source:S
):Option<PointerAuthSchema>{
    if(schema!==null){
        let s={...schema}
        let disc=@compute(tcx,source)
        if(disc!==None){s.constant_discriminator=disc}
        return s
    }
    return schema
}
${notes(0,"struct","Input")}export interface @Input {
    inputs:readonly Ty[]
    output:Ty
    abi:ExternAbi
    c_variadic:boolean
}
${notes(0,"impl")}export class @Input {
    static @fromSig(sig:ty.FnSig):@Input{
        return {inputs:sig.inputs(),output:sig.output(),abi:sig.abi(),c_variadic:sig.c_variadic()}
    }
    static @fromTys(sig:ty.FnSigTys,header:ty.FnHeader):@Input{
        return {inputs:sig.inputs(),output:sig.output(),abi:header.abi(),c_variadic:header.c_variadic()}
    }
}
${notes(0,"fn","extract")}function @extract(tcx:TyCtxt,ty_:Ty):Option<Ty>{
    ty_=tcx.normalize_erasing_regions(ty.TypingEnv.fully_monomorphized(),Unnormalized.new(ty_))
    const {Adt,FnPtr,FnDef}=ty
    for(;;){
        let k=ty_.kind()
        switch(k.tag){
            case Adt:
                if(tcx.lang_items().option_type()===Some(k.def.did())){
                    ty_=k.args.type_at(0)
                    continue
                }
                return None
            case FnPtr:case FnDef:return Some(ty_)
            default:return None
        }
    }
}
${notes(0,"fn","hashFn")}function @hashFn(tcx:TyCtxt,input:@Input):u16{
    if(!matches(input.abi,ExternAbi.C,ExternAbi.System))return 0n
    let enc=@Encoder.new()
    enc.push(b(${byte("unit0")}))
    @encode(enc,tcx,input.output)
    for(let arg of input.inputs){@encode(enc,tcx,arg)}
    if(input.c_variadic){enc.push(b(${byte("unit1")}))}
    enc.push(b(${byte("unit2")}))
    return enc.finish()
}
${notes(0,"enum","DiscType")}${declaration(notes)}
${notes(0,"fn","canonical")}function @canonical(tcx:TyCtxt,ty_:Ty):Ty{
    let k=ty_.kind()
    if(k.tag===ty.Adt&&tcx.is_diagnostic_item(sym.@symbol,k.def.did())){
        let inner=k.args.type_at(0)
        switch(inner.kind().tag){
            case ty.FnPtr:case ty.RawPtr:return inner
            default:break
        }
    }
    return ty_
}
${notes(0,"fn","classify")}function @classify(tcx:TyCtxt,ty_:Ty):@DiscType{
    ty_=@canonical(tcx,ty_)
    let k=ty_.kind()
${notes(4,"_","if","ty")}    if(ty_.is_unit())return @DiscType.@dVoid
    switch(k.tag){
${notes(8,"ty","::","Bool")}        case ty.Bool:return @DiscType.@dBool
        case ty.Char:return @DiscType.@dChar
        case ty.Int:case ty.Uint:return @DiscType.@dInt
        case ty.Float:return @DiscType.@dFloat(k.f)
${notes(8,"ty","::","RawPtr")}        case ty.RawPtr:case ty.Ref:case ty.FnPtr:case ty.Dynamic:case ty.Slice:case ty.Str:
            return @DiscType.@dPointer
${notes(8,"ty","::","Array")}        case ty.Array:return @DiscType.@dArray({elem:k.elem})
${notes(8,"ty","::","Adt")}        case ty.Adt:{
            let def=k.def
            if(def.is_enum())return @DiscType.@dEnumLikeInt
${notes(12,"ty","::","Adt")}            if(def.repr().simd()){
${notes(16,"let","input")}                let input={typing_env:ty.TypingEnv.fully_monomorphized(),value:ty_}
                let layout=tcx.layout_of(input)
                if(!layout.ok){
                    tcx.dcx().delayed_bug(${literal("failure")})
                    return @DiscType.@dOpaque
                }
                let bytes=layout.value.size.bytes()
                return @DiscType.@dVector({bytes})
            }
${notes(12,"let","name")}            let name=tcx.item_name(def.did()).to_string()
            return @DiscType.@dAdtName(name)
        }
        case ty.Foreign:return @DiscType.@dOpaque
        default:return @DiscType.@dOpaque
    }
}
${notes(0,"struct","Encoder")}class @Encoder{
    buf:Vec<u8>=Vec.new()
    static new(){return new @Encoder()}
    push(b:u8){this.buf.push(b)}
    push_str(s:string){this.buf.extend_from_slice(as_bytes(s))}
    finish():u16{return llvm_pointer_auth_stable_siphash(this.buf.bytes())}
}
${notes(0,"fn","encode")}function @encode(enc:@Encoder,tcx:TyCtxt,ty_:Ty):void{
    let cty=@classify(tcx,ty_)
    switch(cty.tag){
${notes(8,"DiscType","::","dBool")}        case ${tag}.@dBool:case ${tag}.@dChar:case ${tag}.@dInt:return enc.push(b(${byte("unit3")}))
        case ${tag}.@dFloat:switch(cty.f.bit_width()){
            case 16:return enc.push_str(${literal("floatCode")})
            case 32:return enc.push(b(${byte("unit4")}))
            case 64:return enc.push(b(${byte("unit5")}))
            case 128:return enc.push(b(${byte("unit6")}))
            default:return enc.push(b(${byte("unit7")}))
        }
        case ${tag}.@dVoid:return enc.push(b(${byte("unit8")}))
${notes(8,"DiscType","::","dPointer")}        case ${tag}.@dPointer:return enc.push(b(${byte("unit9")}))
${notes(8,"DiscType","::","dArray")}        case ${tag}.@dArray:{
            enc.push(b(${byte("unit10")}))
            return @encode(enc,tcx,cty.elem)
        }
${notes(8,"DiscType","::","dEnumLikeInt")}        case ${tag}.@dEnumLikeInt:return enc.push(b(${byte("unit11")}))
${notes(8,"DiscType","::","dAdtName")}        case ${tag}.@dAdtName:{
            enc.push_str(Buffer.byteLength(cty.name).toString())
            enc.push_str(cty.name)
            break
        }
        case ${tag}.@dOpaque:return enc.push(b(${byte("unit12")}))
        case ${tag}.@dVector:{
            enc.push_str(${literal("simdCode")})
            enc.push_str(cty.bytes.toString())
            break
        }
    }
}
${notes(0).trimEnd()}`;
}

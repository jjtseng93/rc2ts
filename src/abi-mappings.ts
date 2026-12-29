import {basename} from "node:path";
import {abiMappingInputs} from "./abi-mapping-inputs";
import {inside,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {mappingArms} from "./mapping-flags";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  return {a:read(t,`#[derive(Debug, Copy, Clone)]
pub struct @Data {
    pub payload_size: @Size,
    pub mode: @Flags,
}
#[derive(Debug, Copy, Clone)]
pub enum @Size {
    Static(u64),
    Slice { element_size: u64 },
}
bitflags!@@decl
impl @Data {
    pub fn @from<'@lt>(tcx: TyCtxt<'@lt>, ty: Ty<'@lt>) -> Self {
        @Data {
            payload_size: @payload(tcx, ty),
            mode: @Flags::@from(tcx, ty),
        }
    }
    pub fn @handle<'@lt, C>(
        cx: &C,
        tcx: TyCtxt<'@lt>,
        ty: Ty<'@lt>,
        arg_abi: &ArgAbi<'@lt, Ty<'@lt>>,
    ) -> Vec<(Self, Ty<'@lt>)>
    where
        Ty<'@lt>: TyAbiInterface<'@lt, C>,
    {
        if let Some(elem_ty) = @element(tcx, ty) {
            let ptr = @Data::@from(tcx, Ty::new_slice(tcx, elem_ty));
            let len = @Data::@from(tcx, tcx.types.usize);
            return arg_abi
                .layout
                .fields
                .index_by_increasing_offset()
                .filter(|&i| arg_abi.layout.field(cx, i).size.bytes() != 0)
                .map(|i| {
                    if arg_abi.layout.field(cx, i).ty == tcx.types.usize {
                        (len, tcx.types.usize)
                    } else {
                        (ptr, Ty::new_mut_ptr(tcx, elem_ty))
                    }
                })
                .collect();
        }
        match arg_abi.layout.backend_repr {
            BackendRepr::ScalarPair { a: _, b: _, b_offset: _ } => (0..2)
                .map(|i| {
                    let ty = arg_abi.layout.field(cx, i).ty;
                    (@Data::@from(tcx, ty), ty)
                })
                .collect(),
            _ => vec![(@Data::@from(tcx, ty), ty)],
        }
    }
}
pub fn @is_region<'@lt>(tcx: TyCtxt<'@lt>, ty: Ty<'@lt>) -> bool {
    matches!(
        ty.kind(),
        ty::Adt(def, _) if Some(def.did()) == tcx.get_diagnostic_item(sym::@symbol)
    )
}
fn @element<'@lt>(tcx: TyCtxt<'@lt>, ty: Ty<'@lt>) -> Option<Ty<'@lt>> {
    if @is_region(tcx, ty) {
        let ty::Adt(_, args) = ty.kind() else { unreachable!() };
        Some(args.type_at(1))
    } else {
        None
    }
}
fn @payload<'@lt>(tcx: TyCtxt<'@lt>, ty: Ty<'@lt>) -> @Size {
    match ty.kind() {
        ty::Slice(elem_ty) => {
            let layout = tcx.layout_of(PseudoCanonicalInput {
                typing_env: TypingEnv::fully_monomorphized(),
                value: elem_ty,
            });
            @Size::Slice { element_size: layout.unwrap().size.bytes() }
        }
        ty::RawPtr(inner, _) | ty::Ref(_, inner, _) => @payload(tcx, inner),
        _ => @Size::Static(
            tcx.layout_of(PseudoCanonicalInput {
                typing_env: TypingEnv::fully_monomorphized(),
                value: ty,
            })
            .unwrap()
            .size
            .bytes(),
        ),
    }
}
impl @Flags {
    fn @from<'@lt>(tcx: TyCtxt<'@lt>, ty: Ty<'@lt>) -> Self {
        use rustc_ast::Mutability::*;
        match ty.kind() @@block
    }
}`)};
}

export function abiMappings(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["TyAbiInterface","ScalarPair","bitflags","index_by_increasing_offset","get_diagnostic_item"].every(k=>tokens.includes(k)))return;
  const {a,emit,d,notes}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  // Keep the u64 representation distinct from number bitsets. The
  // generated filter/map loops interleave each field lookup with its
  // immediate consumer, including when the layout stores a ZST.
  const input=inside(a.decl),name=a.Flags[0];
  read(input,`#[derive(Debug,Copy,Clone,PartialEq,Eq)] #[repr(transparent)]
      pub struct @Flags:u64 @@body`,a);
  distinct([a.Data[0],a.Size[0],name,a.payload[0],a.is_region[0],a.element[0],a.handle[0],a.from[0],...d.uses.map(u=>u.local),
    "Option","Some","None","unreachable","unimplemented","DUMMY_SP","u64","Vec","range","pair","format","Mut","Not","empty","Static","Slice","out","ty_"]);
  const flags=ctx.scope.wideFlags?.(["bitflags"],input);
  if(!flags?.size||flags.has(a.from[0]))throw SyntaxError("unverified wide flags");
  const kinds=abiMappingInputs(ctx,d,a.symbol[0]);
  const head=notes(0,"use"),data=notes(0,"struct","Data"),size=notes(0,"enum","Size"),bits=notes(0,"bitflags");
  const values=[...flags].map(([n,v],i)=>notes(4,"const",n)+(i?"        ":"    export const ")+n+"="+v+(i===flags.size-1?"":",")).join("\n");
  const handle=notes(4,"fn","handle"),ptr=notes(12,"let","ptr"),payload=notes(0,"fn","payload");
  const cases=mappingArms(a.block,kinds,name,flags,notes);
  return emit`${head}import {bitflags,Static,Slice,BackendRepr,TyAbiInterface,sym,ArgAbi,ty,PseudoCanonicalInput,Ty,TyCtxt,TypingEnv,Mut,Not,Option,Some,None,unreachable,unimplemented,DUMMY_SP,u64,Vec,range,pair,format} from "./${basename(ctx.scope.file,".rs")}.inputs"
${data}export type @Data={payload_size:@Size,mode:@Flags}
${size}export type @Size=Static<u64>|Slice<{element_size:u64}>
${bits}export type @Flags=bitflags
export namespace @Flags{
    export function empty(){return 0n}
${values}
}
export namespace @Data{
    export function @from<$tcx>(tcx:TyCtxt<$tcx>,ty:Ty<$tcx>):@Data{
        return {payload_size:@payload(tcx,ty),mode:u64(@Flags.@from(tcx,ty))}
    }
${handle}    export function @handle<$tcx,C>(cx:C,tcx:TyCtxt<$tcx>,ty:Ty<$tcx>,arg_abi:ArgAbi<$tcx,Ty<$tcx>,C>):Vec<[@Data,Ty<$tcx>]>{
        let elem_ty=@element(tcx,ty)
        if(elem_ty){
${ptr}            let ptr=@Data.@from(tcx,Ty.new_slice(tcx,elem_ty))
            let len=@Data.@from(tcx,tcx.types.usize)
            let out=[]
            for(const i of arg_abi.layout.fields.index_by_increasing_offset()){
                if(arg_abi.layout.field(cx,i).size.bytes()==0n)continue
                if(arg_abi.layout.field(cx,i).ty===tcx.types.usize){
                    out.push(pair(len,tcx.types.usize))
                }else{
                    out.push(pair(ptr,Ty.new_mut_ptr(tcx,elem_ty)))
                }
            }
            return out
        }
        if(arg_abi.layout.backend_repr.tag===BackendRepr.ScalarPair){
            let out=[]
            for(const i of range(0,2)){
                let ty=arg_abi.layout.field(cx,i).ty
                out.push(pair(@Data.@from(tcx,ty),ty))
            }
            return out
        }
        return [[@Data.@from(tcx,ty),ty]]
    }
}
export function @is_region<$tcx>(tcx:TyCtxt<$tcx>,ty_:Ty<$tcx>):boolean{
    let k=ty_.kind()
    return k.tag===ty.Adt&&Some(k.def.did())===tcx.get_diagnostic_item(sym.@symbol)
}
function @element<$tcx>(tcx:TyCtxt<$tcx>,ty_:Ty<$tcx>):Option<Ty<$tcx>>{
    if(@is_region(tcx,ty_)){
        let k=ty_.kind()
        if(k.tag!==ty.Adt)return unreachable()
        return Some(k.args.type_at(1))
    }else{return None}
}
${payload}function @payload<$tcx>(tcx:TyCtxt<$tcx>,ty_:Ty<$tcx>):@Size{
    let k=ty_.kind()
    switch(k.tag){
        case ty.Slice:{
            let layout=tcx.layout_of(new PseudoCanonicalInput(TypingEnv.fully_monomorphized(),k.elem_ty))
            return new Slice({element_size:layout.unwrap().size.bytes()})
        }
        case ty.RawPtr:case ty.Ref:return @payload(tcx,k.inner)
        default:return new Static(tcx.layout_of(new PseudoCanonicalInput(TypingEnv.fully_monomorphized(),ty_)).unwrap().size.bytes())
    }
}
export namespace @Flags{
    export function @from<$tcx>(tcx:TyCtxt<$tcx>,ty_:Ty<$tcx>):@Flags{
        let k=ty_.kind()
        switch(k.tag){
${cases}
        }
    }
}
`+notes(0);
}

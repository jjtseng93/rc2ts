import {read} from "./choice-head";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {enumDebugInputs} from "./enum-debug-inputs";

export function enumDebugInfo(tokens:Row,get:()=>RecordIndex){
    if(!["TagEncoding","IntegerExt","PrimitiveExt","primitive_size","cpp_like_debuginfo"].every(t=>tokens.includes(t)))return;
    const {a,d,emit,notes}=visitorSource(tokens,row=>({a:read(row,`
pub mod @type_names;
pub fn @wants_c_like_enum_debuginfo<'@tcx>(
    @tcx: TyCtxt<'@tcx>,
    @enum_type_and_layout: TyAndLayout<'@tcx>,
) -> bool {
    match @enum_type_and_layout.ty.kind() {
        ty::Adt(@adt_def, _) => {
            if !@adt_def.is_enum() {
                return false;
            }
            if @type_names::cpp_like_debuginfo(@tcx)
                && @tag_base_type_opt(@tcx, @enum_type_and_layout)
                    .map(|ty| ty.primitive_size(@tcx).bits())
                    == Some(128)
            {
                return false;
            }
            match @adt_def.variants().len() {
                0 => false,
                1 => {
                    @enum_type_and_layout.size != Size::ZERO && @adt_def.all_fields().count() == 0
                }
                _ => {
                    @adt_def.all_fields().count() == 0
                }
            }
        }
        _ => false,
    }
}
pub fn @tag_base_type<'@tcx>(@tcx: TyCtxt<'@tcx>, @enum_type_and_layout: TyAndLayout<'@tcx>) -> Ty<'@tcx> {
    @tag_base_type_opt(@tcx, @enum_type_and_layout).unwrap_or_else(|| {
        bug!("tag_base_type() called for enum without tag: {:?}", @enum_type_and_layout)
    })
}
fn @tag_base_type_opt<'@tcx>(
    @tcx: TyCtxt<'@tcx>,
    @enum_type_and_layout: TyAndLayout<'@tcx>,
) -> Option<Ty<'@tcx>> {
    assert!(match @enum_type_and_layout.ty.kind() {
        ty::Coroutine(..) => true,
        ty::Adt(@adt_def, _) => @adt_def.is_enum(),
        _ => false,
    });
    match @enum_type_and_layout.layout.variants() {
        Variants::Single { .. } | Variants::Empty => None,
        Variants::Multiple { tag_encoding: TagEncoding::Niche { .. }, tag, .. } => {
            Some(
                match tag.primitive() {
                    Primitive::Bool => Integer::I8,
                    Primitive::Int(t, _) => t,
                    Primitive::Float(f) => Integer::from_size(f.size()).unwrap(),
                    Primitive::Pointer(_) => {


                        @tcx.data_layout.ptr_sized_integer()
                    }
                }
                .to_ty(@tcx, Signedness::Unsigned),
            )
        }
        Variants::Multiple { tag_encoding: TagEncoding::Direct, tag, .. } => {
            Some(tag.primitive().to_ty(@tcx))
        }
    }
}
`)}));
    const ctx=get(),s=ctx.scope;
    const expected=new Set([
        ...["Integer","Primitive","Signedness","Size","TagEncoding","Variants"].map(k=>"rustc_abi::"+k),
        ...["IntegerExt","PrimitiveExt","TyAndLayout"].map(k=>"rustc_middle::ty::layout::"+k),
        "rustc_middle::ty","rustc_middle::ty::Ty","rustc_middle::ty::TyCtxt","rustc_span::bug"
    ]);
    for(const u of d.uses){
        need(!u.vis&&!u.glob&&u.local===u.path.at(-1)&&expected.delete(u.path.join("::")),"debug enum input "+u.local);
    }
    need(!expected.size&&["Some","None","assert","Option"].every(k=>s.prelude(k))&&s.macro(["bug"])?.owner.id==="rustc_span::macros","enum prelude");
    const api=enumDebugInputs(ctx,a.type_names[0]);
    return emit`import {Integer,Primitive,Float_size,Signedness,Size,TagEncoding,Variants,IntegerExt,type TyAndLayout,ty,type Ty,type TyCtxt,bug,debug,@type_names,assert,type Option,Some,None,unwrap,type bool} from "${api}";
${notes(0,"pub","mod")}export {@type_names};
${notes(0,"fn","wants_c_like_enum_debuginfo")}export function @wants_c_like_enum_debuginfo<@tcx>(@tcx: TyCtxt<@tcx>,@enum_type_and_layout: TyAndLayout<@tcx>):bool{
    const [k,@adt_def]=@enum_type_and_layout.ty.kind();
    if(k===ty.Adt){
        if(!@adt_def.is_enum())return false;
        if(@type_names.cpp_like_debuginfo(@tcx)&&
            Number(@tag_base_type_opt(@tcx,@enum_type_and_layout)?.primitive_size(@tcx).bits())===128){
${notes(12,"return","false",";","}","match")}            return false;
        }
        switch(@adt_def.variants().len()){
            case 0:return false;
${notes(12,"enum_type_and_layout",".","size")}            case 1:return @enum_type_and_layout.size.bytes()!==Size.ZERO.bytes()&&@adt_def.all_fields().count()===0;
${notes(12,"adt_def",".","all_fields","(",")",".","count","(",")","==","0","}","}")}            default:return @adt_def.all_fields().count()===0;
        }
    }
    return false;
}
${notes(0,"fn","tag_base_type")}export function @tag_base_type<@tcx>(@tcx:TyCtxt<@tcx>,@enum_type_and_layout:TyAndLayout<@tcx>):Ty<@tcx>{
    return @tag_base_type_opt(@tcx,@enum_type_and_layout)??bug("tag_base_type() called for enum without tag: {:?}",debug(@enum_type_and_layout));
}
function @tag_base_type_opt<@tcx>(@tcx:TyCtxt<@tcx>,@enum_type_and_layout:TyAndLayout<@tcx>):Option<Ty<@tcx>>{
    const [k,@adt_def]=@enum_type_and_layout.ty.kind();
    assert(k===ty.Coroutine||k===ty.Adt&&@adt_def.is_enum());
    const {v,tag_encoding,tag}=@enum_type_and_layout.layout.variants();
    switch(v){
${notes(8,"Variants","::","Single")}        case Variants.Single:case Variants.Empty:return None;
        case Variants.Multiple:{
            if(tag_encoding===TagEncoding.Niche){
${notes(16,"Some","(")}                const {p,t}=tag.primitive();
                return Some(IntegerExt(
                    p===Primitive.Bool ? Integer.I8 :
                    p===Primitive.Int ? t :
                    p===Primitive.Float ? unwrap(Integer.from_size(Float_size(t))) :
${notes(20,"tcx",".","data_layout")}                    @tcx.data_layout.ptr_sized_integer()
                ).to_ty(@tcx,Signedness.Unsigned));
            }
${notes(12,"Some","(","tag")}            return Some(tag.primitive().to_ty(@tcx));
        }
    }
}
`+notes(0);
}

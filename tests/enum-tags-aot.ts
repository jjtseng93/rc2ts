import type * as type_names from "../output/rustc_codegen_ssa/src/debuginfo/type_names.item";
import {wants_c_like_enum_debuginfo,tag_base_type} from "../output/rustc_codegen_ssa/src/debuginfo/mod";
import {IntegerExt,ty,Variants,TagEncoding,type TyCtxt,type Ty,type TyAndLayout} from "../output/rustc_codegen_ssa/src/debuginfo/mod.api";
import {Integer,Primitive,Float,Signedness,Size} from "../output/rustc_abi/src/lib.scalars";
import type {fmt} from "../src/compat";

class Adt{
    countVariants=2;
    fields=0;
    enumeration=true;
    is_enum(){return this.enumeration;}
    variants(){return this;}
    len(){return this.countVariants;}
    all_fields(){return this;}
    count(){return this.fields;}
}
export class Kind{
    constructor(readonly bits:number,readonly tag:ty=ty.Uint,readonly adt=new Adt()){}
    kind():readonly [ty.Adt,Adt]|readonly [Exclude<ty,ty.Adt>]{
        if(this.tag===ty.Adt)return [this.tag,this.adt];
        return [this.tag];
    }
    primitive_size(){return Size.from_bits(BigInt(this.bits));}
}
class Types{
    readonly u8=new Kind(8);
    readonly u16=new Kind(16);
    readonly u32=new Kind(32);
    readonly u64=new Kind(64);
    readonly u128=new Kind(128);
    readonly i8=new Kind(8,ty.Int);
    readonly i16=new Kind(16,ty.Int);
    readonly i32=new Kind(32,ty.Int);
    readonly i64=new Kind(64,ty.Int);
    readonly i128=new Kind(128,ty.Int);
}

export class Session implements TyCtxt<void>{
    readonly types=new Types();
    readonly target={is_like_msvc:false};
    get sess(){return this;}
    get data_layout(){return this;}
    ptr_sized_integer(){return Integer.I64;}
    def_key():type_names.DefKey{return {parent:null,disambiguated_data:{data:{tag:"CrateRoot"},disambiguator:0}};}
    crate_name(){return this;}
    as_str(){return "模組🦀";}
    coroutine_kind(){return null;}
}
export class Layout implements TyAndLayout<void>{
    size=Size.from_bytes(1n);
    ty=new Kind(8,ty.Adt);
    readonly tag=new Tag();
    encoding=TagEncoding.Niche;
    which=Variants.Multiple;

    get layout(){return this;}
    variants():{v:Variants.Single|Variants.Empty;tag?:never;tag_encoding?:never}|{v:Variants.Multiple;tag_encoding:TagEncoding;tag:Tag}{
        if(this.which===Variants.Multiple)return {v:this.which,tag_encoding:this.encoding,tag:this.tag};
        return {v:this.which};
    }
    fmt(f:fmt.Formatter){return f.write_str("🦀型別");}
}
class Value<P extends Primitive[0],T>{
    constructor(readonly p:P,readonly t:T,readonly to_ty:(tcx:Session)=>Ty<void>){}
}
class Tag {
    calls=0;
    #value:Primitive=Primitive.Bool;
    set(value:Primitive){this.#value=value;}
    primitive(){
        const [p,t,sign]=this.#value;
        const convert=(tcx:Session)=>{
            ++this.calls;
            if(p==="Int")return IntegerExt(t).to_ty(tcx,sign);
            throw Error("unexpected direct primitive");
        };
        if(p==="Int")return new Value("Int",t,convert);
        if(p==="Float")return new Value("Float",t,convert);
        return new Value(p==="Pointer"?"Pointer":"Bool",undefined,convert);
    }
}
export function run(){
    const cx=new Session(),l=new Layout();
    if(!wants_c_like_enum_debuginfo(cx,l)||tag_base_type(cx,l)!==cx.types.u8)throw Error("bool");
    l.tag.set(Primitive.Int(Integer.I128,Signedness.Signed));
    if(tag_base_type(cx,l)!==cx.types.u128)throw Error("niche unsigned");
    l.encoding=TagEncoding.Direct;
    cx.target.is_like_msvc=true;
    if(wants_c_like_enum_debuginfo(cx,l)||tag_base_type(cx,l)!==cx.types.i128)throw Error("msvc 128");
    l.encoding=TagEncoding.Niche;
    l.tag.set(Primitive.Float(Float.F32));
    if(!wants_c_like_enum_debuginfo(cx,l)||tag_base_type(cx,l)!==cx.types.u32)throw Error("float");
    l.tag.set(Primitive.Pointer([0]));
    if(tag_base_type(cx,l)!==cx.types.u64)throw Error("pointer");
    l.which=Variants.Single;
    l.ty.adt.countVariants=1;
    l.size=Size.ZERO;
    if(wants_c_like_enum_debuginfo(cx,l))throw Error("empty");
    return "tags/"+l.tag.calls;
}
if(import.meta.main)console.log(run());

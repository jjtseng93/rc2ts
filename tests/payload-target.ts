import {Align,Endian,Integer,Size,type TargetDataLayout} from "../output/rustc_abi/src/lib.receivers";

// Supply one target layout to the checked size arithmetic and ABI probes.
// The traces distinguish a pointer lookup from a bound check.
export function targetLayout(pointer:()=>Size,bound:()=>bigint):TargetDataLayout{
  return {
    endian:Endian.Little,
    i16_align:Align.ONE,i32_align:Align.FOUR,i64_align:Align.EIGHT,i128_align:Align.EIGHT,
    f16_align:Align.ONE,f32_align:Align.FOUR,f64_align:Align.EIGHT,x87_f80_align:Align.EIGHT,f128_align:Align.EIGHT,
    vector_align:[[Size.from_bytes(8n),Align.EIGHT]],
    default_address_space:[0],instruction_address_space:[0],c_enum_min_size:Integer.I32,
    obj_size_bound:bound,
    obj_size_bound_in(){return this.obj_size_bound();},
    ptr_sized_integer(){return this.pointer_size().bytes()===4n?Integer.I32:Integer.I64;},
    ptr_sized_integer_in(){return this.ptr_sized_integer();},
    rust_vector_align(){return this.i64_align;},
    pointer_size:pointer,
    pointer_offset(){return Size.ZERO;},
    pointer_align(){return this.pointer_size().bytes()===4n?this.i32_align:this.i64_align;},
    pointer_align_in(){return this.pointer_align();},
    pointer_offset_in(){return this.pointer_offset();},
    pointer_size_in(){return this.pointer_size();},
  };
}

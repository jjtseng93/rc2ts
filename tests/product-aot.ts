import {Reg,RegKind} from "../output/rustc_abi/src/callconv/reg";
import {Reg as Projected,Size,Align,Primitive,Float,type TargetDataLayout} from "../output/rustc_abi/src/lib.receivers";

const dl={
  i16_align:Align.FOUR,i32_align:Align.FOUR,i64_align:Align.EIGHT,i128_align:Align.MAX,
  f16_align:Align.ONE,f32_align:Align.ONE,f64_align:Align.EIGHT,x87_f80_align:Align.MAX,f128_align:Align.FOUR,
  rust_vector_align(size:Size){return size.bits()===64n?Align.EIGHT:Align.ONE;}
} as TargetDataLayout;
const cx={data_layout(){return dl;}};
for(const r of [
  Reg.i8(),Reg.i16(),Reg.i32(),Reg.i64(),Reg.i128(),Reg.f16(),Reg.f32(),Reg.f64(),Reg.x87_f80(),Reg.f128(),
  Reg.opaque_vector(Size.from_bits(64)),{kind:RegKind.from_primitive(Primitive.Float(Float.PpcF128)),size:Size.from_bits(128)},
  Projected.i32(),Projected.opaque_vector(Reg.i32().size),
]){
  console.log(String(Reg.scratch_align(r,cx).bytes()));
}

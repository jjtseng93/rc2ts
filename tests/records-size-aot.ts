import {Align, Endian, Integer, Size, type TargetDataLayout} from "../output/rustc_abi/src/lib.receivers";

const log:string[]=[];
const layout:TargetDataLayout={
  endian:Endian.Little,
  i16_align:Align.ONE,i32_align:Align.FOUR,i64_align:Align.EIGHT,i128_align:Align.EIGHT,
  f16_align:Align.ONE,f32_align:Align.FOUR,f64_align:Align.EIGHT,x87_f80_align:Align.EIGHT,f128_align:Align.EIGHT,
  default_address_space:[0],instruction_address_space:[0],c_enum_min_size:Integer.I32,
  obj_size_bound(){log.push("bound");return 1024n;},
  obj_size_bound_in(){return this.obj_size_bound();},
  ptr_sized_integer(){return Integer.I64;},
  ptr_sized_integer_in(){return this.ptr_sized_integer();},
  rust_vector_align(){return this.i64_align;},
  pointer_size(){return Size.from_bits(64);},
  pointer_offset(){return Size.ZERO;},
  pointer_align(){return this.i64_align;},
  pointer_align_in(){return this.pointer_align();},
  pointer_offset_in(){return this.pointer_offset();},
  pointer_size_in(){return this.pointer_size();},
};
const cx={data_layout(){log.push("layout");return layout;}};
console.log("🦀",Size.ZERO.bits().toString(),Align.ONE.bytes_usize(),Align.MAX.bytes_usize());
for(const n of [0n,1n,4n,8n,9n,32n,63n,64n,1023n,1024n,(1n<<29n),(1n<<30n),(1n<<61n)-1n,1n<<63n]){
  const bytes=Size.from_bytes(n);
  const align=Align.from_bytes(n),bits=Align.from_bits(n);
  if(align.ok)console.log(n,"aligned",align.value.bytes());else console.log(n,"bad",align.error.tag,align.error.v0);
  if(bits.ok)console.log(n,"bits",bits.value.bits());else console.log(n,"err",bits.error.tag,bits.error.v0);
  console.log(n,bytes.is_aligned(Align.EIGHT),String(bytes.align_to(Align.EIGHT).bytes()),String(Size.try_from_bits(n)?.bytes()));
  log.length=0;
  const plus=bytes.checked_add(Size.from_bytes(1),cx),twice=bytes.checked_mul(2n,cx);
  console.log(String(plus?.bytes()),String(twice?.bytes()),log.join(","));
}
for(const bits of [0,8,256,0xffff_ffff_ffff_fff8n])console.log(String(Size.from_bits(bits).bits()));
try{Size.from_bytes(1n<<61n).bits();}catch(e){console.log(String(e));}
try{Size.from_bits(9);}catch(e){console.log(String(e));}
try{Size.from_bytes(1n<<53n).bytes_usize();}catch(e){console.log(String(e));}

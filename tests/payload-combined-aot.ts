import {scalarSize} from "./payload-scalar";
// All thirteen consumers exercise the same caller-supplied ABI surface.
// Each receives the same input, including the same context and methods.
import {AvrCallConv} from "../output/rustc_target/src/callconv/avr";
import {M64KCallConv} from "../output/rustc_target/src/callconv/m68k";
import {MSP430CallConv} from "../output/rustc_target/src/callconv/msp430";
import {CSkyCallConv} from "../output/rustc_target/src/callconv/csky";
import {HexagonCallConv} from "../output/rustc_target/src/callconv/hexagon";
import {BpfCallConv} from "../output/rustc_target/src/callconv/bpf";
import {X86Win64CallConv} from "../output/rustc_target/src/callconv/x86_win64";
import {Nvptx64CallConv,Nvptx64KernelCallConv} from "../output/rustc_target/src/callconv/nvptx64";
import {XtensaCallConv} from "../output/rustc_target/src/callconv/xtensa";
import {MipsCallConv} from "../output/rustc_target/src/callconv/mips";
import {targetLayout} from "./payload-target";
import {SparcCallConv} from "../output/rustc_target/src/callconv/sparc";
import {AmdGpuCallConv} from "../output/rustc_target/src/callconv/amdgpu";
import {ArgAttributes,PassMode,IndirectMode,type PassModeData,type ArgAbi,type Reg,type Uniform,type CastTarget} from "../output/rustc_target/src/callconv";
import {Align,BackendRepr,Float,Integer,Numeric,Primitive,Signedness,Size,CanonAbi,type AddressSpace,type Scalar,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {Arch,TargetOptions,RustcAbi} from "../output/rustc_target/src/spec/mod.receivers";

const options=new TargetOptions();
const layoutTarget=targetLayout(()=>Size.from_bytes(4n),()=>1n<<31n);
const align=Align.from_bytes(2n);
if(!align.ok)throw Error("invalid alignment");
const sharedAlign=align.value;
const cx={
  target_spec(){return {options,arch:Arch.Arm,pointer_width:32};},
  data_layout(){return layoutTarget;},
};
type Context=typeof cx;
type Ty=TyAbiInterface<unknown,Context,Ty>;
const abi=CanonAbi.C;
const avr=AvrCallConv.new<unknown,Ty,Context>(cx,abi,false);
const m68k=M64KCallConv.new<unknown,Ty,Context>(cx,abi,false);
const msp=MSP430CallConv.new<unknown,Ty,Context>(cx,abi,false);
const csky=CSkyCallConv.new<unknown,Ty,Context>(cx,abi,false);
const hexagon=HexagonCallConv.new<unknown,Ty,Context>(cx,abi,false);
const bpf=BpfCallConv.new<unknown,Ty,Context>(cx,abi,false);
const sparc=SparcCallConv.new<unknown,Ty,Context>(cx,abi,false);
const win=X86Win64CallConv.new<unknown,Ty,Context>(cx,abi,false);

const amdgpu=AmdGpuCallConv.new<unknown,Ty,Context>(cx,CanonAbi.GpuKernel,false);
const regular=Nvptx64CallConv.new<unknown,Ty,Context>(cx,abi,false);
const kernel=Nvptx64KernelCallConv.new<unknown,Ty,Context>(cx,abi,false);

function mode(flags:number):PassModeData{
  if(flags&8)return {PassMode:PassMode.Ignore};
  const a=ArgAttributes.new();
  if(flags&16)return {PassMode:PassMode.Indirect,attrs:a,address_space:[23],mode:IndirectMode.OnStack};
  if(flags&1)return {PassMode:PassMode.Pair,Pair:[a,ArgAttributes.new()]};
  return {PassMode:PassMode.Direct,Direct:a};
}

function run(bytes:bigint,flags:number){
  const log:string[]=[];
  options.rustc_abi=flags&16?RustcAbi.Softfloat:null;
  const scalar:Scalar={
    tag:"Union",value:Primitive.Int(Integer.I128,Signedness.Unsigned),
    is_bool(){return false;},
    is_uninit_valid(){return true;},size:scalarSize,
    primitive(){return this.value;},
  };
  const size=Size.from_bytes(bytes);
  const repr=flags&1?{tag:BackendRepr.Memory,sized:!(flags&2)}:
    flags&2?{tag:BackendRepr.ScalarPair,a:scalar,b:scalar,b_offset:size}:
    {tag:BackendRepr.Scalar,data:scalar};
  const zero=BigInt(bytes)===0n;
  const parent={size,fields:{count(){return zero||flags&2?0:1;}}};
  const layout={
    size,layout:parent,
    field(context:Context,index:number){
      if(context!==cx||index!==0)throw Error("invalid field request");
      const backend_repr=flags&16?{tag:BackendRepr.ScalarPair,a:scalar,b:scalar,b_offset:size}:
        {tag:BackendRepr.SimdVector,element:scalar,count:3};
      return {...this,backend_repr,aggregate:false};
    },
    align:sharedAlign,
    is_zst(){return zero;},
    backend_repr:repr,
    aggregate:!!(flags&1),
    is_aggregate(){return this.aggregate;},
    is_sized(){return !(flags&2);},
    is_unit(){return !!(flags&1);},
    is_never(){return !(flags&1);},
    complex_number(context:Context):Numeric|null{
      if(context!==cx)throw Error("wrong context");
      if(flags&2)return null;
      function size(this:Numeric){return Size.from_bytes(this.tag===Numeric.Float?16n:2n);}
      function reg_kind(this:Numeric){return this.tag===Numeric.Float?"Float" as const:"Integer" as const;}
      if(flags&16)return {tag:Numeric.Float,data:Float.F128,size,reg_kind};
      return {tag:Numeric.Int,data:[Integer.I16,flags&1?Signedness.Signed:Signedness.Unsigned],size,reg_kind};
    },
    pass_indirectly_in_non_rustic_abis(context:Context){
      if(context!==cx)throw Error("wrong context");
      return !!(flags&4);
    },
  };
  const arg={
    layout,mode:mode(flags),
    is_ignore(){return !!(flags&8);},
    make_indirect(){log.push("M");},
    make_indirect_from_ignore(){log.push("F");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    pass_amdgpu_kernel_arg(space:AddressSpace|null){
      if(!space)throw Error("missing address space");
      const [id]=space;
      log.push("A"+id);
    },
    pass_by_stack_offset(pad:unknown){log.push(pad===null?"K":"invalid padding");},
    cast_to_and_pad_i32(value:Uniform,count:number){log.push("P"+count+":"+value.total.bytes());},
    cast_to(value:Reg|Uniform|CastTarget){
      if("rest" in value)log.push("T"+value.rest.total.bytes());
      else if("unit" in value)log.push("U"+value.total.bytes());
      else log.push((value.kind==="Integer"?"R":"X")+value.size.bytes());
    },
  } as unknown as ArgAbi<unknown,Ty>;
  win.compute_ret_abi(cx,arg);
  win.compute_arg_abi(cx,arg,false);
  log.push("/");
  avr.compute_ret_abi(cx,arg);
  avr.compute_arg_abi(cx,arg,false);
  log.push("/");
  m68k.compute_ret_abi(cx,arg);
  m68k.compute_arg_abi(cx,arg,false);
  log.push("/");
  msp.compute_ret_abi(cx,arg);
  msp.compute_arg_abi(cx,arg,false);
  log.push("/");
  csky.compute_ret_abi(cx,arg);
  csky.compute_arg_abi(cx,arg,false);
  log.push("/");
  hexagon.compute_ret_abi(cx,arg);
  hexagon.compute_arg_abi(cx,arg,false);
  log.push("/");
  bpf.compute_ret_abi(cx,arg);
  bpf.compute_arg_abi(cx,arg,false);
  log.push("/");
  regular.compute_ret_abi(cx,arg);
  regular.compute_arg_abi(cx,arg,false);
  log.push("/");
  kernel.compute_ret_abi(cx,arg);
  kernel.compute_arg_abi(cx,arg,false);
  log.push("/");
  const xtensa=XtensaCallConv.new<unknown,Ty,Context>(cx,abi,false);
  xtensa.compute_ret_abi(cx,arg);
  xtensa.compute_arg_abi(cx,arg,false);
  log.push("/");
  amdgpu.compute_ret_abi(cx,arg);
  amdgpu.compute_arg_abi(cx,arg,false);
  log.push("/");
  sparc.compute_ret_abi(cx,arg);
  sparc.compute_arg_abi(cx,arg,false);
  log.push("/");
  const mips=MipsCallConv.new<unknown,Ty,Context>(cx,abi,false);
  mips.compute_ret_abi(cx,arg);
  mips.compute_arg_abi(cx,arg,false);
  return log.join("");
}
for(let f=0;f<32;f++)for(const n of [0n,1n,2n,3n,4n,5n,8n,9n,16n,17n,1n<<54n])
  console.log(f,String(n),run(n,f));

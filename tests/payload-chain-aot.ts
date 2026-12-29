import {scalarSize} from "./payload-scalar";
import {AArch64CallConv,compute_rust_abi_info} from "../output/rustc_target/src/callconv/aarch64";
import {Reg,type ArgAbi,type Uniform} from "../output/rustc_target/src/callconv";
import {Arch,TargetOptions,RustcAbi} from "../output/rustc_target/src/spec/mod.receivers";
import {Align,BackendRepr,CanonAbi,Float,Float_size,Primitive,Size,type Scalar,
  type TargetDataLayout,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {Ok} from "../src/compat";
import {onSpan,onSpanTransition} from "../src/host-spans";

const log:string[]=[],events:string[]=[];
const options=new TargetOptions();
const target={options,arch:Arch.AArch64 as Arch,pointer_width:64};
const dl={obj_size_bound(){return 65536n;}} as TargetDataLayout;
const cx={target_spec(){return target;},data_layout(){return dl;}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
function convention(){
  return AArch64CallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
}
function scalar(value:Primitive):Scalar{
  return {tag:"Union",value,is_bool(){return false;},is_uninit_valid(){return true;},size:scalarSize,primitive(){return this.value;}};
}
function arg(label:string,n:number,mode:string,f:Float=Float.F32){
  const alignment=Align.from_bytes(16n);
  if(!alignment.ok)throw Error("invalid alignment");
  const size=Size.from_bytes(BigInt(n)),b=scalar(Primitive.Float(f));
  const repr=mode==="pair"?{tag:BackendRepr.ScalarPair,a:scalar(Primitive.Bool),b,b_offset:size}:
    {tag:BackendRepr.Scalar,data:b};
  return {
    layout:{size,backend_repr:repr,align:Align.EIGHT,unadjusted_abi_align:alignment.value,
      is_sized(){return mode!=="unsized";},
      is_scalable_vector(){return mode==="scalable";},
      is_aggregate(){return mode!=="scalar"&&mode!=="pair";},
      pass_indirectly_in_non_rustic_abis(){return mode==="stack";},
      homogeneous_aggregate(context:typeof cx){
        if(context!==cx)throw Error("invalid context");
        return Ok({unit(){return mode==="hfa"?Reg.f32():null;}});
      },
    },
    make_indirect(){log.push(label+"*");},
    extend_integer_width_to(bits:bigint){log.push(label+"+"+bits);},
    cast_to(v:Uniform|Reg){
      if("total" in v)log.push(label+(v.is_consecutive?"C":"N")+v.unit.kind+v.unit.size.bytes()+"/"+v.total.bytes());
      else if("kind" in v&&v.kind==="Integer")log.push(label+"Integer"+v.size.bytes());
      else throw Error("unexpected register");
    },
  } as unknown as ArgAbi<unknown,Ty>;
}
function flush(){console.log(log.join(" "));log.length=0;}

const off=onSpan(event=>{events.push(event.field);});
const close=onSpanTransition((name,phase)=>{events.push(phase+"."+name);});
const normal=convention();
normal.compute_arg_abi(cx,arg("A",16,"hfa"),false);
off();close();
console.log(events.join(" "));
normal.compute_arg_abi(cx,arg("B",16,"mixed"),false);
normal.compute_ret_abi(cx,arg("C",16,"mixed"));
normal.compute_ret_abi(cx,arg("D",32,"mixed"));
normal.compute_arg_abi(cx,arg("E",4,"stack"),false);
normal.compute_ret_abi(cx,arg("F",8,"unsized"));
normal.compute_arg_abi(cx,arg("G",4,"scalable"),false);
flush();

options.is_like_darwin=true;
const darwin=convention();
darwin.compute_ret_abi(cx,arg("H",2,"scalar",Float.F16));
darwin.compute_arg_abi(cx,arg("I",8,"mixed"),false);
options.is_like_darwin=false;
options.is_like_windows=true;
target.arch=Arch.Arm64EC;
const win=convention();
for(const n of [0,1,3,4,8,16])win.compute_arg_abi(cx,arg(String(n),n,"scalar"),true);
win.compute_arg_abi(cx,arg("J",3,"scalar"),false);
flush();

options.rustc_abi=RustcAbi.Softfloat;
const ret=arg("ret",2,"scalar",Float.F16B);
const args=[arg("x",4,"scalar"),arg("y",8,"pair"),arg("z",16,"pair")];
compute_rust_abi_info<unknown,Ty,typeof cx>(cx,{args,ret});
win.compute_arg_abi(cx,arg("K",16,"hfa"),false);
flush();
for(const f of [Float.F16,Float.F16B,Float.F32,Float.F64,Float.X87F80,Float.F128,Float.PpcF128]){
  const size=Float_size(f);
  if(!(size instanceof Size))throw Error("invalid float size");
  log.push(String(size.bits()));
}
flush();

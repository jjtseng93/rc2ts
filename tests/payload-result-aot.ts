import {ArmCallConv} from "../output/rustc_target/src/callconv/arm";
import {Align,ArmCall,CanonAbi,Size,type TargetDataLayout,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {Reg,type ArgAbi,type Uniform} from "../output/rustc_target/src/callconv";
import {Os,CfgAbi,Arch,TargetOptions} from "../output/rustc_target/src/spec/mod.receivers";
import {Err,Ok} from "../src/compat";
const cAbi=CanonAbi.C;
const options=new TargetOptions();
const log:string[]=[];
const dl={obj_size_bound(){return 65536n;}} as TargetDataLayout;
let reads=0;
const cx={target_spec(){reads++;return {options,arch:Arch.Arm,pointer_width:32};},data_layout(){log.push("d");return dl;}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
function value(mode:string){
  if(mode==="none")return null;
  if(mode==="f16")return Reg.f16();
  if(mode==="vector")return Reg.opaque_vector(Size.from_bytes(16n));
  if(mode==="short")return Reg.opaque_vector(Size.from_bytes(4n));
  if(mode==="int")return Reg.i32();
  if(mode==="ppc")return {kind:"PpcF128" as const,size:Size.from_bytes(16n)};
  return Reg.f32();
}
function run(os:number,abi:number,mode:string,n:number){
  options.os=os===1?Os.Windows:os===2?Os.WatchOs:Os.None;
  options.cfg_abi=os===3?CfgAbi.EabiHf:CfgAbi.Unspecified;
  reads=0;
  const conv=ArmCallConv.new<unknown,Ty,typeof cx>(cx,abi===1?CanonAbi.Arm(ArmCall.Aapcs):
    abi===3?CanonAbi.Arm(ArmCall.CCmseNonSecureCall):cAbi,abi===2);
  const arg={
    layout:{
      size:Size.from_bytes(BigInt(n)),align:Align.EIGHT,unadjusted_abi_align:Align.FOUR,
      is_sized(){return mode!=="unsized";},is_aggregate(){return mode!=="scalar";},
      pass_indirectly_in_non_rustic_abis(){return mode==="indirect";},
      homogeneous_aggregate(context:typeof cx){
        if(context!==cx)throw Error("invalid context");
        log.push("h");
        return mode==="err"?Err({}):Ok({unit(){log.push("u");return value(mode);}});
      },
    },
    make_indirect(){log.push("M");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    cast_to(v:Uniform){
      if(!("total" in v))throw Error("uniform expected");
      const {unit,total,is_consecutive}=v;
      const {size,kind}=unit;
      log.push((is_consecutive?"C":"N")+(typeof kind==="string"?kind:"Vector")+size.bytes()+"/"+total.bytes());
    },
  } as unknown as ArgAbi<unknown,Ty>;
  log.length=0;
  try{
    conv.compute_ret_abi(cx,arg);
    log.push("|");
    conv.compute_arg_abi(cx,arg,false);
  }catch(e){log.push(String(e));}
  console.log(os,abi,mode,n,log.join(""),reads);
}
for(let os=0;os<4;os++)for(let abi=0;abi<4;abi++)for(const mode of
  ["normal","unsized","scalar","indirect","vector","short","f16","int","err","none","ppc"]){
  for(const n of [4,16,24,72])run(os,abi,mode,n);
}

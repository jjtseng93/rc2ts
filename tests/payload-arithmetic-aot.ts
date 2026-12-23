import {XtensaCallConv} from "../output/rustc_target/src/callconv/xtensa";
import {ArgAttributes,PassMode,IndirectMode,type ArgAbi,type PassModeData,type Reg,type Uniform} from "../output/rustc_target/src/callconv";
import {Align,BackendRepr,Size,type CanonAbi,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";

const cx={
  data_layout():never{throw Error("unexpected data layout request");},
  target_spec():never{throw Error("unexpected target spec request");},
};
type Ty=TyAbiInterface<unknown,typeof cx>;
const abi=0 as unknown as CanonAbi;
function mode(kind:number):PassModeData{
  const attrs=ArgAttributes.new();
  attrs.pointee_size=Size.from_bytes(37n);
  if(kind===0)return {PassMode:PassMode.Indirect,attrs,address_space:[23],mode:IndirectMode.AmdgpuKernelArg};
  if(kind===3)return {PassMode:PassMode.IndirectUnsized,attrs,meta_attrs:ArgAttributes.new()};
  if(kind===4)return {PassMode:PassMode.Ignore};
  return {PassMode:PassMode.Direct,Direct:attrs};
}
function run(bytes:bigint,align:Align,kind:number,taken:number){
  const conv=XtensaCallConv.new<unknown,Ty,typeof cx>(cx,abi,false);
  const log:string[]=[];
  let preload=true;
  const zero=BigInt(bytes)===0n;
  const layout={
    size:Size.from_bytes(bytes),align,
    backend_repr:kind===2?{tag:BackendRepr.SimdVector}:{tag:BackendRepr.Memory,sized:kind!==3},
    is_aggregate(){return kind===1;},
    is_zst(){return zero;},
    pass_indirectly_in_non_rustic_abis(context:typeof cx){
      if(context!==cx)throw Error("wrong context");
      return preload||kind===5;
    },
  };
  const arg={
    layout,mode:mode(kind),
    is_ignore(){return kind===4;},
    make_indirect(){log.push("M");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    pass_by_stack_offset(pad:unknown){log.push(pad===null?"K":"invalid padding");},
    cast_to(value:Reg|Uniform){
      if("unit" in value)log.push("U"+value.unit.size.bytes()+":"+value.total.bytes());
      else log.push("R"+value.size.bytes());
    },
  } as unknown as ArgAbi<unknown,Ty>;
  for(let i=0;i<taken;i++)conv.compute_arg_abi(cx,arg,false);
  preload=false;
  log.push("/");
  const original=arg.mode;
  try{conv.compute_ret_abi(cx,arg);}catch(e){log.push(String(e));}
  if(original!==arg.mode)throw Error("replaced mode");
  if(original.PassMode===PassMode.Indirect){
    const [address]=original.address_space!;
    log.push("I"+original.mode+":"+original.attrs.pointee_size.bytes()+":"+address);
  }
  for(let i=0;i<2;i++){
    log.push("/");
    conv.compute_arg_abi(cx,arg,false);
  }
  return log.join("");
}
for(const n of [1n,4n,8n,16n,32n]){
  const align=Align.from_bytes(n);
  if(!align.ok)throw Error("invalid alignment");
  for(const bytes of [0n,1n,4n,5n,8n,9n,16n,17n,24n,9_007_199_254_740_993n])
    for(let kind=0;kind<6;kind++)for(let taken=0;taken<8;taken++)
      console.log(String(n),String(bytes),kind,taken,run(bytes,align.value,kind,taken));
}

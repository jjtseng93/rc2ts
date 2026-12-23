import {Nvptx64CallConv,Nvptx64KernelCallConv} from "../output/rustc_target/src/callconv/nvptx64";
import {ArgAttributes,CastTarget,PassMode,IndirectMode,Reg,Uniform,type PassModeData,type ArgAbi} from "../output/rustc_target/src/callconv";
import {Align,Size,type CanonAbi,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";

const cx={data_layout():never{throw Error("unexpected data layout request");}};
type Ty=TyAbiInterface<unknown,typeof cx>;
const abi=0 as unknown as CanonAbi;
const regular=Nvptx64CallConv.new<unknown,Ty,typeof cx>(cx,abi,false);
const kernel=Nvptx64KernelCallConv.new<unknown,Ty,typeof cx>(cx,abi,false);

function mode(tag:PassMode):PassModeData{
  const a=ArgAttributes.new(),b=ArgAttributes.new();
  b.pointee_size=Size.from_bytes(43n);
  switch(tag){
    case PassMode.Ignore:return {PassMode:tag};
    case PassMode.Direct:return {PassMode:tag,Direct:a};
    case PassMode.Pair:return {PassMode:tag,Pair:[a,b]};
    case PassMode.Cast:return {PassMode:tag,pad_i32_count:3,cast:CastTarget.from(Uniform.from(Reg.i64()))};
    case PassMode.Indirect:return {PassMode:tag,attrs:b,mode:IndirectMode.OnStack,address_space:null};
    case PassMode.IndirectUnsized:return {PassMode:tag,attrs:a,meta_attrs:b};
  }
}
function run(bytes:bigint,align:Align,tag:PassMode,flags:number){
  const log:string[]=[];
  const layout={
    size:Size.from_bytes(bytes),align,
    is_aggregate(){return !!(flags&1);},
    is_sized(){return !(flags&2);},
    is_unit(){return !!(flags&1);},
    is_never(){return !!(flags&2);},
    pass_indirectly_in_non_rustic_abis(context:typeof cx){
      if(context!==cx)throw Error("wrong context");
      return !!(flags&4);
    },
  };
  const arg={
    layout,mode:mode(tag),
    is_ignore(){return !!(flags&8);},
    make_indirect(){log.push("M");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    cast_to(value:Uniform|CastTarget){
      if("rest" in value){
        const [reg]=value.prefix.as_slice();
        log.push("P"+value.prefix.len()+":"+value.prefix.capacity()+":"+reg.size.bytes()+
          ":"+value.rest.unit.size.bytes()+":"+value.rest.total.bytes());
      }else log.push("U"+value.unit.size.bytes()+":"+value.total.bytes());
    },
  } as unknown as ArgAbi<unknown,Ty>;
  try{regular.compute_ret_abi(cx,arg);}catch(e){log.push(String(e));}
  log.push("/");
  try{regular.compute_arg_abi(cx,arg,false);}catch(e){log.push(String(e));}
  log.push("/");
  try{kernel.compute_ret_abi(cx,arg);}catch(e){log.push(String(e));}
  log.push("/");
  try{kernel.compute_arg_abi(cx,arg,false);}catch(e){log.push(String(e));}
  return log.join("");
}

for(const n of [1n,2n,4n,8n,16n,32n]){
  const align=Align.from_bytes(n);
  if(!align.ok)throw Error("expected valid alignment");
  for(const bytes of [1n,n,n+1n,n*2n,9_007_199_254_740_993n])
    for(let tag=0;tag<6;tag++)for(let f=0;f<9;f++)
      console.log(String(n),String(bytes),tag,f,run(bytes,align.value,tag,f));
}

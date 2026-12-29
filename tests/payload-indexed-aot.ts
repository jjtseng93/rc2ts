import {scalarSize} from "./payload-scalar";
import {WasmCallConv} from "../output/rustc_target/src/callconv/wasm";
import type {ArgAbi,Reg} from "../output/rustc_target/src/callconv";
import {BackendRepr,CanonAbi,Float,Integer,Primitive,RegKind,Signedness,Size,TagEncoding,Variants,
  type Scalar,type TyAbiInterface,type VariantsData} from "../output/rustc_abi/src/lib.receivers";

const cx={data_layout():never{throw Error("unused layout");}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
const conv=WasmCallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
const log:string[]=[];
function union(value:Primitive):Scalar{
  return {tag:"Union",value,is_bool(){return false;},is_uninit_valid(){return true;},size:scalarSize,primitive(){return this.value;}};
}
function variants(mode:string,size:Size):VariantsData<number,number>{
  return mode==="niche"||mode==="direct"||mode==="fields"||mode==="enum"?{
      kind:Variants.Multiple,tag:union(Primitive.Int(Integer.I32,Signedness.Signed)),tag_field:0,
      tag_encoding:mode==="niche"?{tag:TagEncoding.Niche,niche_start:0n,niche_variants:{start:0,last:1},untagged_variant:0}:{tag:TagEncoding.Direct},
      variants:[false,mode==="fields"].map(full=>({
        field_offsets:full?[size]:[],size:size,backend_repr:{tag:BackendRepr.Memory,sized:true},
      })),
    }:{kind:Variants.Single,index:0};
}
class Layout {
  readonly size;
  readonly variants;
  readonly fields;
  readonly backend_repr;
  constructor(readonly mode:string,readonly depth:number,readonly leaf:Primitive){
    this.size=Size.from_bytes(mode==="padded"&&!depth?8n:4n);
    this.backend_repr=depth||mode==="vector"?{tag:BackendRepr.Memory,sized:true}:{tag:BackendRepr.Scalar,data:union(leaf)};
    this.fields={count(){log.push("#");return mode==="empty"?0:mode==="two"||mode==="zst"?2:1;}};
    this.variants=variants(mode,this.size);
  }
  is_enum(){return this.mode==="enum";}
  is_sized(){return this.mode!=="unsized";}
  pass_indirectly_in_non_rustic_abis(){return this.mode==="indirect";}
  is_aggregate(){return this.depth>0&&this.mode!=="enum";}
  is_zst(){return this.mode==="unit";}
  peel_transparent_wrappers_from_non_1zst(context:typeof cx){
    if(context!==cx)throw Error("invalid peel");
    return this;
  }
  field(context:typeof cx,i:number):Layout{
    if(context!==cx||this.depth<=0)throw Error("invalid field");
    log.push("f"+i);
    return new Layout(this.mode==="zst"&&!i?"unit":this.depth===1&&this.mode!=="padded"&&this.mode!=="vector"?"scalar":this.mode,this.depth-1,this.leaf);
  }
}
function run(mode:string,depth:number,p:Primitive){
  const value={
    layout:new Layout(mode,depth,p),
    make_indirect(){log.push("M");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    cast_to(reg:Reg){log.push(String(reg.kind)+reg.size.bytes());},
  } as unknown as ArgAbi<unknown,Ty>;
  log.length=0;
  conv.compute_ret_abi(cx,value);
  log.push("/");
  conv.compute_arg_abi(cx,value,false);
  console.log(mode,depth,RegKind.from_primitive(p),log.join(""));
}
for(const mode of ["direct","fields","niche","enum","empty","two","zst","padded","vector","indirect","unsized"])run(mode,1,Primitive.Float(Float.F32));
for(const p of [Primitive.Bool,Primitive.Int(Integer.I128,Signedness.Signed),Primitive.Pointer([0]),Primitive.Float(Float.PpcF128),
  Primitive.Float(Float.F128),Primitive.Float(Float.F64),Primitive.Float(Float.F32),Primitive.Float(Float.F16),
  Primitive.Float(Float.F16B),Primitive.Float(Float.X87F80)]){
  for(const depth of [0,1,3])run("scalar",depth,p);
}

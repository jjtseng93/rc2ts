import {PowerPC64CallConv} from "../output/rustc_target/src/callconv/powerpc64";
import {Reg, type ArgAbi, type Uniform, type CastTarget} from "../output/rustc_target/src/callconv";
import {non_1zst_field,non_zst_field_ignore_alignment} from "../output/rustc_abi/src/layout/ty.receivers";
import {Arch,LlvmAbi,Os,TargetOptions} from "../output/rustc_target/src/spec/mod.receivers";
import {Align,CanonAbi,FieldsShape,Size,type TargetDataLayout,
  type TyAbiInterface,type TyAndLayout} from "../output/rustc_abi/src/lib.receivers";
import {Ok} from "../src/compat";

const options=new TargetOptions();
const target={options,arch:Arch.PowerPC64 as Arch,pointer_width:64};
const dl={obj_size_bound(){return 4096n;}} as TargetDataLayout;
const cx={target_spec(){return target;},data_layout(){return dl;}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
type Layout=TyAndLayout<unknown,Ty>;
const log:string[]=[];
function conv(abi:LlvmAbi,os:Os){
  options.llvm_abiname=abi;options.os=os;
  return PowerPC64CallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
}

class Shape{
  constructor(readonly tag:FieldsShape,readonly children:Node[]){}
  count(){return this.children.length;}
}
class Node{
  fields:Shape;
  size:Size;
  reads=0;
  transparent=false;
  align=Align.EIGHT;
  aggregate=true;
  indirect=false;
  constructor(n:number,tag=FieldsShape.Primitive,children:Node[]=[],private readonly unit:Reg|null=null){
    this.fields=new Shape(tag,children);this.size=Size.from_bytes(BigInt(n));
  }
  is_zst(){return this.size.bytes()===0n;}
  is_1zst(){return this.is_zst()&&this.align.bytes()===1n;}
  is_transparent(){return this.transparent;}
  field(context:typeof cx,i:number){
    this.reads++;
    const nodes=this.fields.children;
    if(i<0||i>=nodes.length)throw RangeError("index");
    let index=0;
    for(const field of nodes){
      if(index++!==i)continue;
      if(context!==cx)throw Error("unexpected field");
      return field;
    }
    throw Error("missing field");
  }
  is_sized(){return true;}
  is_aggregate(){return this.aggregate;}
  pass_indirectly_in_non_rustic_abis(){return this.indirect;}
  complex_number(){return null;}
  homogeneous_aggregate(){const value=this.unit;return Ok({unit(){return value;}});}
}
class Arg{
  constructor(readonly layout:Node){}
  make_indirect(){log.push("indirect");}
  extend_integer_width_to(n:bigint){log.push("extend"+n);}
  pass_by_stack_offset(a:Align){log.push("stack"+a.bytes());}
  cast_to(v:Uniform|Reg|CastTarget){
    if("rest" in v)log.push("pair"+v.rest.unit.size.bytes());
    else if("total" in v)log.push((v.is_consecutive?"words":"unit")+v.unit.size.bytes()+"/"+v.total.bytes());
    else if("kind" in v&&v.kind==="Integer")log.push("reg"+v.size.bytes());
    else throw Error("unexpected register");
  }
}
function arg(layout:Node){return new Arg(layout) as unknown as ArgAbi<unknown,Ty>;}
function layout(n:Node){return n as unknown as Layout;}
const one=new Node(0);one.align=Align.ONE;
const zero=new Node(0);
const leaf=new Node(4);
const unit=Reg.f32();
const union=new Node(4,FieldsShape.Union,[one,leaf],unit);
const two=new Node(4,FieldsShape.Union,[leaf,leaf,one],unit);
const none=new Node(0,FieldsShape.Arbitrary,[one,one]);
const padded=new Node(4,FieldsShape.Arbitrary,[zero,leaf]);
const found=non_1zst_field(layout(union),cx);
const unaligned=non_zst_field_ignore_alignment(layout(padded),cx);
if(!found||found.second!==layout(leaf)||!unaligned||unaligned.second!==layout(leaf))throw Error("unique field");
if(non_1zst_field(layout(none),cx)!==null||non_1zst_field(layout(two),cx)!==null)throw Error("zero or multiple");
console.log(found.first,unaligned.first,two.reads);
const first=conv(LlvmAbi.ElfV1,Os.Linux);
first.compute_arg_abi(cx,arg(union),false);
union.transparent=true;
first.compute_arg_abi(cx,arg(union),true);
first.compute_ret_abi(cx,arg(union));
const many=new Node(4,FieldsShape.Arbitrary,[one,two,leaf],unit);
first.compute_arg_abi(cx,arg(many),false);
first.compute_arg_abi(cx,arg(new Node(4,FieldsShape.Array,[leaf],unit)),false);
console.log(many.reads,log.join(" "));
log.length=0;
const second=conv(LlvmAbi.ElfV2,Os.Linux);
second.compute_ret_abi(cx,arg(new Node(32,FieldsShape.Arbitrary,[],unit)));
second.compute_ret_abi(cx,arg(new Node(36,FieldsShape.Arbitrary,[],unit)));
second.compute_arg_abi(cx,arg(new Node(17)),false);
const scalar=new Node(4);scalar.aggregate=false;
second.compute_ret_abi(cx,arg(scalar));
const special=new Node(4);special.indirect=true;
second.compute_arg_abi(cx,arg(special),false);
const aix=conv(LlvmAbi.Unspecified,Os.Aix);
aix.compute_arg_abi(cx,arg(leaf),false);
aix.compute_ret_abi(cx,arg(leaf));
console.log(log.join(" "));

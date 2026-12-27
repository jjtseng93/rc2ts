import {MipsCallConv} from "../output/rustc_target/src/callconv/mips";
import {type ArgAbi,type CastTarget,type Reg,type Uniform} from "../output/rustc_target/src/callconv";
import {Align,CanonAbi,Float,Integer,Numeric,Signedness,Size,type RegKind,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {Mut,u8} from "../src/compat";
import {targetLayout} from "./payload-target";

const trace:string[]=[];
let pointer=4n;
const dl=targetLayout(()=>{trace.push("P");return Size.from_bytes(pointer);},()=>{throw Error("unexpected bound check");});
const cx={data_layout(){trace.push("D");return dl;}};
type Context=typeof cx;
type Ty=TyAbiInterface<unknown,Context,Ty>;
const widths=[1n,2n,4n,8n,16n,2n,2n,4n,8n,10n,16n,16n];
const ints=[Integer.I8,Integer.I16,Integer.I32,Integer.I64,Integer.I128];
const floats=[Float.F16,Float.F16B,Float.F32,Float.F64,Float.X87F80,Float.F128,Float.PpcF128];
const aligns=[Align.ONE,Align.FOUR,Align.EIGHT,Align.MAX];

function run(bytes:bigint,kind:number,flags:number){
  trace.length=0;
  pointer=flags&8?8n:4n;
  const conv=MipsCallConv.new<unknown,Ty,Context>(cx,CanonAbi.C,false);
  const n=widths[kind];
  function reg_kind():RegKind{trace.push("K");return kind<5?"Integer":kind===11?"PpcF128":"Float";}
  function size(){trace.push("Z");return Size.from_bytes(n);}
  const value:Numeric|null=kind<5?
    {tag:Numeric.Int,data:[ints[kind],flags&8?Signedness.Unsigned:Signedness.Signed],reg_kind,size}:
    kind<12?{tag:Numeric.Float,data:floats[kind-5],reg_kind,size}:null;
  let checking=false;
  const layout={
    size:Size.from_bytes(bytes),align:aligns[flags>>4],
    complex_number(context:Context){
      if(context!==cx)throw Error("wrong component context");
      trace.push("C");return value;
    },
    is_sized(){trace.push("S");return checking||!(flags&2);},
    is_aggregate(){trace.push("A");return checking||!!(flags&1);},
    pass_indirectly_in_non_rustic_abis(context:Context){
      if(context!==cx)throw Error("wrong indirect context");
      trace.push("I");return !checking&&!!(flags&4);
    },
  };
  const arg={
    layout,
    make_indirect(){trace.push("M");},
    extend_integer_width_to(bits:bigint){trace.push("W"+bits);},
    cast_to(value:Reg|CastTarget){
      if("rest" in value){
        const {prefix,attrs,rest}=value;
        if(!prefix.is_empty()||attrs.regular[0]!==0||rest.is_consecutive)throw Error("invalid uniform");
        trace.push("T"+rest.unit.kind+":"+rest.unit.size.bytes()+":"+rest.total.bytes());
      }else trace.push("R"+value.kind+":"+value.size.bytes());
    },
    cast_to_and_pad_i32(target:Uniform,pad:number){
      if(target.unit.kind!=="Integer"||target.unit.size.bytes()!==4n||target.is_consecutive)
        throw Error("invalid padding target");
      trace.push("B"+pad+":"+target.total.bytes());
    },
  } as unknown as ArgAbi<unknown,Ty>;
  try{
    conv.compute_ret_abi(cx,arg);
    trace.push("/");
    conv.compute_arg_abi(cx,arg,false);
    trace.push("/");
    // A second argument exposes writes made through both earlier borrows.
    checking=true;
    layout.align=Align.EIGHT;
    conv.compute_arg_abi(cx,arg,false);
  }catch(e){trace.push(String(e));}
  return trace.join("");
}

const equal=Align.from_bytes(4n);
if(!equal.ok)throw Error("invalid alignment");
const a=equal.value,b=Align.FOUR;
console.log(a.max(b)===b,a.min(b)===a,Align.MAX.min(b)===b,Align.ONE.max(b)===b,u8.from(false),u8.from(true));
const acc=new Mut<Size>(Size.ZERO);
for(const n of [1n,1n<<53n,0xffff_ffff_ffff_ffffn,3n]){
  try{Size.add_assign(acc,Size.from_bytes(n));}catch(e){console.log(String(e));}
  console.log(String(acc.v.bytes()));
}
for(const bytes of [1n,5n,8n,9_007_199_254_740_993n])for(let kind=0;kind<13;kind++)for(let flags=0;flags<64;flags++)
  console.log(String(bytes),kind,flags,run(bytes,kind,flags));

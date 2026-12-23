import {targetLayout} from "./payload-target";
import {Align, Size} from "../output/rustc_abi/src/lib.receivers";

const log:string[]=[];
const layout=targetLayout(()=>Size.from_bits(64),()=>{log.push("bound");return 1024n;});
const cx={data_layout(){log.push("layout");return layout;}};
console.log("🦀",Size.ZERO.bits().toString(),Align.ONE.bytes_usize(),Align.MAX.bytes_usize());
for(const n of [0n,1n,4n,8n,9n,32n,63n,64n,1023n,1024n,(1n<<29n),(1n<<30n),(1n<<61n)-1n,1n<<63n]){
  const bytes=Size.from_bytes(n);
  const align=Align.from_bytes(n),bits=Align.from_bits(n);
  if(align.ok)console.log(n,"aligned",align.value.bytes());else console.log(n,"bad",align.error.tag,align.error.v0);
  if("error" in bits){
    if(bits.ok)throw Error("invalid error tag");
    console.log(n,"err",bits.error.tag,bits.error.v0);
  }else{
    if(!bits.ok)throw Error("invalid success tag");
    console.log(n,"bits",bits.value.bits());
  }
  console.log(n,bytes.is_aligned(Align.EIGHT),String(bytes.align_to(Align.EIGHT).bytes()),String(Size.try_from_bits(n)?.bytes()));
  log.length=0;
  const plus=bytes.checked_add(Size.from_bytes(1),cx),twice=bytes.checked_mul(2n,cx);
  console.log(String(plus?.bytes()),String(twice?.bytes()),log.join(","));
}
for(const bits of [0,8,256,0xffff_ffff_ffff_fff8n])console.log(String(Size.from_bits(bits).bits()));
try{Size.from_bytes(1n<<61n).bits();}catch(e){console.log(String(e));}
try{Size.from_bits(9);}catch(e){console.log(String(e));}
try{Size.from_bytes(1n<<53n).bytes_usize();}catch(e){console.log(String(e));}

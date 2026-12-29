import {Svh} from "../output/rustc_data_structures/src/svh";
import {impl} from "../output/rustc_data_structures/src/svh.api";
import {Fingerprint} from "../output/rustc_data_structures/src/fingerprint";
import {Err,Ok} from "../src/compat";

function check(ok:boolean){if(!ok)throw Error("unsigned hex conversion");}

class Sink {
  text="";
  readonly failure=Err(new Error("pad"));
  constructor(readonly fail:boolean){}
  pad(s:string){
    this.text+="🦀"+s;
    return this.fail?this.failure:Ok(undefined);
  }
}
function verify(lo:bigint,hi:bigint,expected:string){
  const pair=Fingerprint.new(lo,hi),svh=Svh.new(pair);
  check(Svh.as_fingerprint(svh)===pair);
  check(Svh.as_u128(svh)===(hi<<64n|lo));
  check(Svh.to_hex(svh)===expected);
  for(const fail of [false,true]){
    const sink=new Sink(fail),r=impl.fmt.Display_for_Svh.fmt(svh,sink);
    if(r.ok)check(!fail);else check(fail&&r===sink.failure);
    check(sink.text==="🦀"+expected);
  }
}

export function run(){
  verify(0n,0n,"00000000000000000000000000000000");
  verify(0xfedcba9876543210n,0x123n,"0000000000000123fedcba9876543210");
  const max=(1n<<64n)-1n;
  verify(max,max,"ffffffffffffffffffffffffffffffff");
  verify(1n,1n<<63n,"80000000000000000000000000000001");
}
if(import.meta.main)run();

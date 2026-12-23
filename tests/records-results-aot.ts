import {target as gnu} from "../output/rustc_target/src/spec/targets/s390x_unknown_linux_gnu";
import {target as musl} from "../output/rustc_target/src/spec/targets/s390x_unknown_linux_musl";
import {target as bare} from "../output/rustc_target/src/spec/targets/s390x_unknown_none_softfloat";
import {Align} from "../output/rustc_abi/src/lib.records.Target";

const first=gnu().options.min_global_align;
const second=musl().options.min_global_align;
const third=bare().options.min_global_align;
if(first?.pow2!==1||second?.pow2!==1||third?.pow2!==1)throw Error("target alignment");
for(const bits of [0n,1n,8n,16n,24n,32n,1n<<32n,1n<<33n,1n<<63n,(1n<<64n)-1n]){
    const result=Align.from_bits(bits);
    if("error" in result){
        if(result.ok)throw Error("invalid error tag");
        console.log(bits,"err",result.error.tag,result.error.v0);
    }else{
        if(!result.ok)throw Error("invalid success tag");
        console.log(bits,"ok",result.value.pow2);
    }
}

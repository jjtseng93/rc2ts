import {Json,impl,serde_deserialize_from_str} from "../output/rustc_target/src/json";
import {Abi,Text,Str,Values,TargetMetadata,ParseResult} from "../output/rustc_target/src/json.api";
import {CanonAbi} from "../output/rustc_abi/src/canon_abi";
import {StdCrate,StdSupport} from "../output/rustc_target/src/spec";
class Endian {
    constructor(private bit:number){}
    as_str(){return new Str(this.bit===0?"little":"big")}
}
class Source {
    declare Error:string;
    deserialize_string(){return {ok:true as const,value:"7"}}
    custom(message:string){return "bad: "+message}
}
const num=impl.ToJson_for.get("u64")!(0xffff_ffff_ffff_ffffn);
console.log(num.toString(),impl.ToJson_for.get("i64")!(-7n).toString());
const text=new Str("A🦊"),v=new Values([text]);
console.log(impl.ToJson_forbool(true).toString(),impl.ToJson_forstr(text).toString());
console.log(impl.ToJson_forString(text).toString(),impl.ToJson_forCow_str(text).toString());
console.log(impl.ToJson_forslice(v).toString(),impl.ToJson_forVec(v).toString());
console.log(impl.ToJson_forpair([text,text]).toString(),impl.ToJson_forOption(text).toString(),impl.ToJson_forOption(null).toString());
let object=impl.ToJson_forBTreeMap([[text,text],[new Text("k"),text]]);
console.log(impl.ToJson_forJson(object).toString());
const target=new TargetMetadata({description:"😄",tier:3n,host_tools:false,std:true,standard_library_support:StdSupport.from_crate(StdCrate.Std)});
console.log(impl.ToJson_forTargetMetadata(target).toString());
console.log(impl.ToJson_forEndian(new Endian(0)).toString(),impl.ToJson_forEndian(new Endian(1)).toString());
console.log(impl.ToJson_forCanonAbi(new Abi(CanonAbi.C)).toString());
const codec=serde_deserialize_from_str({from_str(s:string){return new ParseResult<bigint,string>({ok:true,value:BigInt(s)})}});
const n=codec.deserialize(new Source());
if(n.ok)console.log(n.value);

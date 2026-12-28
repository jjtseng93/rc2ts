import {Limit} from "../output/rustc_structures/src/limit";
import {Ok} from "../src/compat";
function check(ok:boolean){if(!ok)throw Error("word limit");}
export function limits(){
    const max=Limit.unlimited(),start=Limit.new(28n),factor=Limit.from(3n);
    check(max.v0===18446744073709551615n);
    check(start.value_within_limit(28n)&&!start.value_within_limit(29n));
    check(start.div(factor.v0).v0===9n&&start.mul(factor.v0).v0===84n);
    check(max.mul(2n).v0===max.v0-1n);
    let text="";
    check(start.fmt({options:{width:4,fill:"🦀"},write_str(s){text+=s;return Ok(undefined);}}).ok);
    check(text==="🦀🦀28");
    const small=Limit.new(2147483647n).full_string(),wide=Limit.new(2147483648n).full_string();
    check(small.tag==="Number"&&small.data===2147483647&&wide.tag==="Str"&&wide.data==="2147483648");
    return max.full_string().data;
}
if(import.meta.main)console.log(limits());

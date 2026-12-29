import {WrappingRange} from "../output/rustc_abi/src/wrapping_range";
import {Size,Signedness} from "../output/rustc_abi/src/lib.scalars";
import {debug_value} from "../src/compat";
const byte=Size.from_bytes(1);
for(const values of [[200n,50n,190n],[200n,50n,60n],[10n,96n,181n],[0n,128n],[0n,129n],[200n,200n,200n],[]]){
    const r=WrappingRange.smallest_range_containing(values,byte);
    if(!r){console.log("none");continue;}
    const signed=r.no_signed_wraparound(byte),unsigned=r.no_unsigned_wraparound(byte);
    console.log(r.start,r.end,r.contains(0n),r.contains_range(r,byte),r.width(byte),signed.ok&&signed.value,unsigned.ok&&unsigned.value);
    console.log(debug_value(r),debug_value(r.debug_as(byte,Signedness.Signed)),debug_value(r.debug_as(byte,Signedness.Unsigned)));
}
const large=Size.from_bytes(16);
const full=WrappingRange.full(large);
console.log(full.end,debug_value(full.debug_as(large,Signedness.Signed)),full.no_signed_wraparound(large).ok);
console.log(full.with_start(100n).with_end(12n).width(large),full.width(large));

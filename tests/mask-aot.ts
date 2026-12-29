import * as t from "../output/rustc_middle/src/mir/interpret/allocation/init_mask/tests";
t.uninit_mask();
t.materialize_mask_within_range();
t.grow_within_unused_bits_with_full_overwrite();
t.grow_same_state_within_unused_bits();
t.grow_mixed_state_within_unused_bits();
t.grow_within_unused_bits_with_overlap();
t.grow_mixed_state_within_unused_bits_and_full_overwrite();
t.grow_same_state_outside_capacity();
console.log("ok");
import {Size} from "../output/rustc_abi/src/lib.scalars";
import {AllocRange,alloc_range} from "../output/rustc_middle/src/mir/interpret/allocation.ranges";
import {InitMask,range_as_init_chunks} from "../output/rustc_middle/src/mir/interpret/allocation/init_mask.mask";

const mask=InitMask.new(Size.from_bytes(256),false);
const all=alloc_range(Size.ZERO,Size.from_bytes(256));
mask.set_range(AllocRange.subrange(all,AllocRange.from_usize({start:63,end:193})),true);
mask.set_range(AllocRange.from_usize({start:65,end:129}),false);
const it=range_as_init_chunks(mask,all);
for(let chunk=it.next();chunk!==null;chunk=it.next()){
  const {start,end}=chunk.range();
  console.log(chunk.is_init(),Number(start.bytes()),Number(end.bytes()));
}
const result=mask.is_range_initialized(AllocRange.from_usize({start:63,end:210}));
if(result.ok)throw Error("unexpected initialized range");
console.log(Number(result.error.start.bytes()),Number(result.error.size.bytes()));

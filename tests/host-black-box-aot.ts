import {black_box} from "../src/std-checked";

let calls=0;
const original={text:"🐈🙂",count:0};
function next(){calls++;return original;}
const actual=black_box(next());
if(calls!==1||actual!==original)throw Error("black_box changed argument evaluation");
actual.count++;
if(original.count!==1||original.text!=="🐈🙂")throw Error("black_box copied or froze the payload");
if(!Object.is(black_box(-0),-0)||!Object.is(black_box(NaN),NaN)||
   black_box(Infinity)!==Infinity||black_box(0xffff_ffff_ffff_ffffn)!==0xffff_ffff_ffff_ffffn)
  throw Error("black_box changed the primitive value");
const array=[3,4,5];
if(black_box(array)!==array||black_box(null)!==null||black_box(undefined)!==undefined)
  throw Error("black_box changed identity");

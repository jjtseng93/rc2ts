import {Unhasher,type UnhashMap,type UnhashSet,type UnindexMap} from "../output/rustc_data_structures/src/unhash";

const one=Unhasher.default(),two=Unhasher.default();
const max=0xffff_ffff_ffff_ffffn;
one.write_u64(0n);
one.write_u64(max);
console.log(one.finish()===max,two.finish()===0n);

let refused=false,checked=false;
try{two.write([0,255]);}catch{refused=true;}
try{one.write_u64(1n);}catch{checked=true;}
console.log(refused,checked,one.finish()===max);

const names:UnhashMap<bigint,string>=new Map();
const ids:UnhashSet<bigint>=new Set();
const entries:UnindexMap<bigint,string>=new Map();
names.set(max,"山🦊");
ids.add(max);
entries.set(max,names.get(max)!);
console.log(ids.has(one.finish()),entries.get(max));

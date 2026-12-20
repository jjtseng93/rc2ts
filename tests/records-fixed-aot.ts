import {TEST_KEY,EXPECTED64} from "../output/rustc_middle/src/ptrauth/llvm_siphash/llvm_siphash_vectors";

console.log(JSON.stringify(TEST_KEY));
console.log(JSON.stringify(EXPECTED64));
console.log(Object.isFrozen(TEST_KEY),Object.isFrozen(EXPECTED64));
const rows=Array.from(EXPECTED64);
for(let i=0;i<rows.length;i++)console.log(Object.isFrozen(rows[i]));

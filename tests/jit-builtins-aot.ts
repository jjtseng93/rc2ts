import {register_functions_for_jit,CMP_RESULT_TY} from "../output/rustc_codegen_cranelift/src/compiler_builtins";
import {JITBuilder,type LinkedSymbol} from "../src/host-jit";

// Deterministic, non-callable addresses let the test verify all 64 bits
// across the process boundary without passing a pointer to another process.
const input:LinkedSymbol[]=[];
let iarg=0;
for(const desc of Array.from(Bun.argv,String)){
  if(iarg++<2)continue;
  const i=desc.indexOf("(");
  input.push({name:desc.slice(0,i),signature:desc.slice(i),abi:"C",address:0xf000_0000_0000_0000n + BigInt(input.length)});
}
const builder=new JITBuilder(input);
register_functions_for_jit(builder);
console.log(CMP_RESULT_TY.code);
for(const name of builder.names())console.log(name+"="+builder.address(name));

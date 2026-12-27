import {TrivialLiftImpls,TrivialTypeTraversalImpls,TrivialTypeTraversalAndLiftImpls} from "../output/rustc_middle/src/macros";
import {TryFromU32} from "../output/rustc_codegen_llvm/src/macros";
console.log(TrivialLiftImpls(["u8","資料"]));
console.log(TrivialTypeTraversalImpls(["Vec<u16>"]));
console.log(TrivialTypeTraversalAndLiftImpls(["A",",","B"]));
console.log(TryFromU32.expand("色",["綠","紅"]));

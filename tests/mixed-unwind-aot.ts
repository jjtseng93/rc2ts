// Import the full branch corpus into the same process as both registered
// queries. All three consume the same Exit, session and indexed block model.
import "./index-fold-aot";
import {query} from "./ffi-unwind-aot";
const cx=query();
if(cx.lints.length!==3||cx.borrows!==0)throw Error("mixed unwind queries");
console.log("mixed unwind ok");

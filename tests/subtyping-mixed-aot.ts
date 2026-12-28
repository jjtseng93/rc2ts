import "./branch-fold-mixed-aot";
import {run} from "./subtyping-aot";
const {body,calls}=run();
console.log(calls,body.local_decls.length,body.basic_blocks.len());

import {run as fold} from "./branch-fold-aot";
import {run} from "./enum-branches-aot";
if(fold().changes!==1)throw Error("branch fold");
console.log(run().report);

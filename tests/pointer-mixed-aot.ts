import {run as fields} from "./fields-aot";
import {report} from "./param-usage-aot";
import {run} from "./pointer-aot";
import {BorrowedFieldProjectionMode as Mode} from "../output/rustc_mir_transform/src/check_pointers";
if(!fields().length||!report())throw Error();
console.log(run(Mode.FollowProjections),run(Mode.NoFollowProjections));

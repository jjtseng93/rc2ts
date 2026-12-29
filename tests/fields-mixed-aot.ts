import {run,report} from "./fields-aot";
import {exercise,plainPlace} from "./mir-patch-aot";
exercise(plainPlace());
console.log(report(),run(true).length,run(false,true).length);

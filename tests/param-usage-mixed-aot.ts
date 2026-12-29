import {exercise,plainPlace} from "./mir-patch-aot";
import {report} from "./param-usage-aot";
exercise(plainPlace());
console.log(report());

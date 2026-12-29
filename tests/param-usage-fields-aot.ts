import {run} from "./fields-aot";
import {report} from "./param-usage-aot";
if(!run(false).length)throw Error("field lints");
console.log(report());

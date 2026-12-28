// Keep both typed consumers of the edit queue in one native graph.
import {exercise,plainPlace} from "./mir-patch-aot";
exercise(plainPlace());
import {run} from "./branch-fold-aot";
console.log(run().values.length);

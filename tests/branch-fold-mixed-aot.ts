// Keep both typed consumers of the edit queue in one native graph.
import "./mir-patch-aot";
import {run} from "./branch-fold-aot";
console.log(run().values.length);

import {exercise} from "./mir-patch-aot";
import {Projected} from "./place-prefixes";
exercise(new Projected([]));
import {run} from "./deref-aot";
console.log(run(false),run(true));

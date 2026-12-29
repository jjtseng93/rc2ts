import {exercise} from "./patch-exercise";
import {Projected} from "./place-prefixes";
import {Kind} from "./mir-handles";
exercise(new Projected([]),new Kind());
import {run} from "./deref-aot";
console.log(run(false),run(true));

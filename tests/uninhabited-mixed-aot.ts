import {exercise,plainPlace} from "./mir-patch-aot";
import {run} from "./uninhabited-aot";
import {DefKind} from "../output/rustc_mir_transform/src/lint_and_remove_uninhabited.api";
exercise(plainPlace());
console.log(run(DefKind.Fn),run(DefKind.Const));

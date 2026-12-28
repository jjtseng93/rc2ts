import "./subtyping-mixed-aot";
import {run} from "./call-edges-aot";
console.log(run(false,0).added,run(true,0).added);

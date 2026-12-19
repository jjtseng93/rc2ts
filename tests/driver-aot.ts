import {main} from "../output/rustc/src/main.partial";
import {invoke,Invocation} from "../src/driver-interface";

const [,,input]=process.argv;
const request=new Invocation(["llvm-ir"],String(input));
const status=await invoke(request,main);
if(status)process.exit(1);
else console.log(request.ir);

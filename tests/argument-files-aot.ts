import {arg_expand_all,raw_args} from "../output/rustc_driver_impl/src/args";
import {EarlyDiagCtxt} from "../src/host-diagnostics";

const dcx=new EarlyDiagCtxt();
try{
  const args=raw_args(dcx);
  console.log(JSON.stringify(arg_expand_all(dcx,args.slice(1))));
}catch(e){
  if(!dcx.errors.length)throw e;
  console.log(JSON.stringify(dcx.errors));
}

import {ImplicitCtxt,tls} from "../output/rustc_middle/src/ty/context/tls";
import {CompilerInput,Session} from "../src/interface";
import {CodegenOptions,UnstableOptions} from "../src/session";

function verbose(){return tls.with(tcx=>tcx.gcx.sess.verbose_internals());}
function optional(){return tls.with_opt(option=>option?.gcx.sess.verbose_internals());}

function run(flag:boolean):boolean{
  const sess=new Session({input:CompilerInput.Str("測試.rs","fn main() {}")},{
    unstable_opts:new UnstableOptions(false,false,flag),cg:new CodegenOptions(),debug_assertions:true
  });
  const context=ImplicitCtxt.new({sess});
  if(context.query!==null||context.query_depth!==0||context.task_deps!==2)throw Error("defaults");
  return tls.enter_context(context,()=>{
    if(verbose()!==flag||optional()!==flag)throw Error("wrong context");
    if(!flag)throw Error("inner");
    let failed=false;
    try{run(false);}catch(e){failed=String(e)==="Error: inner";}
    return failed&&verbose();
  });
}
export function verify(){
  if(optional()!==undefined||!run(true)||optional()!==undefined)throw Error("leaked context");
  let caught=false;
  try{verbose();}catch(e){caught=String(e)==="Error: no ImplicitCtxt stored in tls";}
  if(!caught)throw Error("missing panic");
}
if(import.meta.main)verify();

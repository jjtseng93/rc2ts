import {ImplicitCtxt,tls} from "../output/rustc_middle/src/ty/context/tls";
import {CompilerInput,Session} from "../src/interface";
import {CodegenOptions,UnstableOptions} from "../src/session";
import {DebugForNormalized,Obligation,MismatchedProjectionTypes} from "../output/rustc_infer/src/traits/structural_impls";
import {ThinVec,debug_fmt as fmt} from "../src/collections";

let text="",limit=100;
const stopped=Error("failed");
const f:fmt.Formatter={
  write_str(value){
    if(limit--===0)return {ok:false,error:stopped};
    text+=value;return {ok:true,value:undefined};
  }
};
class Word{
  constructor(readonly value:string){}
  debug(out:fmt.Formatter){return out.write_str(this.value);}
}
function run(flag:boolean){
  const sess=new Session({input:CompilerInput.Str("測試.rs","fn main() {}")},{
    unstable_opts:new UnstableOptions(false,false,flag),cg:new CodegenOptions(),debug_assertions:true
  });
  const context=ImplicitCtxt.new({sess});
  return tls.enter_context(context,()=>{
    const item=new Obligation<unknown,Word>({predicate:new Word("🦀"),cause:new Word("🚧"),param_env:new Word("A"),recursion_depth:flag ? 9223372036854775808n : 3});
    const obligations=ThinVec.new<Obligation<unknown,Word>>();
    obligations.push(item);obligations.push(item);
    const normalized=new DebugForNormalized<unknown,Word>();
    text="";limit=100;
    const x=normalized.fmt({value:new Word("X"),obligations},f);
    const expected=flag?"Obligation(predicate=🦀, cause=🚧, param_env=A, depth=9223372036854775808)":"Obligation(predicate=🦀, depth=3)";
    if(!x.ok||text!=="Normalized(X, ["+expected+", "+expected+"])")throw Error("normalized");
    text="";limit=100;
    const err=new MismatchedProjectionTypes<unknown>();
    if(!err.fmt({err:new Word("錯誤")},f).ok||String(text)!=="MismatchedProjectionTypes(錯誤)")throw Error("error");
    for(const n of [0,1,4,8]){
      text="";limit=n;
      const failed=normalized.fmt({value:new Word("X"),obligations},f);
      if(failed.ok||failed.error!==stopped)throw Error("formatter");
    }
  });
}
export function verify(){run(false);run(true);}
if(import.meta.main)verify();

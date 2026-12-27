import {ThinVec} from "../src/collections";
import {fmt,traits} from "../output/rustc_middle/src/traits/mod.fmt";
import {ImplSource} from "../output/rustc_middle/src/traits/structural_impls";

let calls="",text="";
class Label {
  constructor(readonly value:string){}
  debug(f:fmt.Formatter):fmt.Result {
    calls+=this.value;
    return f.write_str(this.value);
  }
}
let budget=100;
const fault=Error("write failed");
const f:fmt.Formatter={
  write_str(s){
    if(budget--===0)return {ok:false,error:fault};
    text+=s;
    return {ok:true,value:undefined};
  },
};
const src=new Label("來源"),nested=ThinVec.new<Label>();
nested.push(new Label("α"));nested.push(new Label("🦀"));
const args=new Label("參數"),def=new Label("鍵");
const debug=new ImplSource<"a",Label>();
const user=traits.ImplSource.UserDefined<"a",Label>({impl_def_id:def,args,nested});
debug.fmt(traits.ImplSource.Builtin(src,nested),f);
debug.fmt(traits.ImplSource.Param(ThinVec.new<Label>()),f);
debug.fmt(user,f);
console.log(text,calls);
for(const n of [0,1,2,4,5,7,8]){
  budget=n;text="";calls="";
  const result=debug.fmt(user,f);
  if(result.ok||result.error!==fault)throw Error("failure did not propagate");
  console.log(n,JSON.stringify(calls),JSON.stringify(text));
}

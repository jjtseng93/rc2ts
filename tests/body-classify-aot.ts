import {Category,RvalueFunc} from "../output/rustc_mir_build/src/builder/expr/category";
import {ExprKind} from "../output/rustc_middle/src/thir.variants.ExprKind";

function describe(ek:ExprKind<"_">){
  const result=Category.of(ek);
  if(result===null)return "None";
  if("data" in result)return result.data===RvalueFunc.Into?"Into":"AsRvalue";
  return result.tag;
}
const ret:ExprKind<"_">={tag:ExprKind.Return,value:null};
const zst:ExprKind<"_">={tag:ExprKind.ZstLiteral,user_ty:null};
console.log(describe(ret),ret.value,describe(zst),zst.user_ty);
// Every arm ignores its fields. Passing just the tag checks the full dispatch table.
for(const tag of Object.values(ExprKind)){
  console.log(tag,describe({tag} as ExprKind<"_">));
}

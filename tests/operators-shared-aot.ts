import {AssocOp} from "../output/rustc_ast/src/util/parser";
import {AssocOp as Previous} from "../output/rustc_ast/src/util/parser.partial";
import {Token,TokenKind as K,type TokenKindValue} from "../output/rustc_ast/src/token.partial";
let count=0;
for(let k=K.Eq;k<=K.ShrEq;k++){
  const token=Token.new(k as TokenKindValue,{lo:0,hi:1});
  const old=Previous.from_token(token),current=AssocOp.from_token(token);
  if(!current||!old){
    if(current!==null||old!==null)throw Error("operator presence changed");
  }else{
    if(old.fixity()!==current.fixity()||old.precedence()!==current.precedence()||
        old.is_comparison()!==current.is_comparison()||old.bin_op!==null&&old.bin_op!==current.op||
        old.aop!==null&&old.aop!==current.op||current.is_assign_like()!==(old.bin_op===null))throw Error("operator changed");
    count++;
  }
}
console.log(count);

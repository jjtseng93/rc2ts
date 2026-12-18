import {Token,TokenKind as K} from "../output/rustc_ast/src/token.partial";
export function literal(k:Token["kind"]){
 if(typeof k==="object" && "value" in k && k.tag===K.Literal)return k.value;
 return null;
}

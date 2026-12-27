import {InvalidIdentReason as Reason} from "../output/rustc_expand/src/diagnostics";
import * as lexer from "../output/rustc_lexer/src/lib.char";

for(const input of ["","🚀發射","1a","藍天🦀",".","Δ_9😀"]){
  const result=Reason.new(input);
  if(result.tag===Reason.Empty)console.log("empty");
  else if(result.tag===Reason.InvalidStart)console.log(result.symbol,result.start);
  else console.log(result.symbol,result.not_continue);
}
for(const c of ["_","茶","9","😀"," ","\t","\n","\u200f","\u2028"])
  console.log(c.codePointAt(0),lexer.is_id_start(c),lexer.is_id_continue(c),lexer.is_whitespace(c),lexer.is_horizontal_whitespace(c));

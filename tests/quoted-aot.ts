import {Session,CompilerInput,StripTokens,new_parser_from_file} from "../src/interface";
import {Parser,Edition,token,exp} from "../src/quoted";
import {parse_one_tt,RulePart} from "../output/rustc_expand/src/mbe/quoted.partial";
import {compute_locs} from "../output/rustc_expand/src/mbe/macro_parser.partial";

const [,,path]=process.argv;
const file=String(path??"examples/rules.rs");
const sess=new Session({input:CompilerInput.File(file)});
const p=await new_parser_from_file(sess.psess,file,StripTokens.Nothing,null);
if(!(p instanceof Parser) || p.parse_ident().name!=="macro_rules" || !p.eat(exp.Bang))throw Error("macro");
const name=p.parse_ident().name;
if(!p.eat(exp.OpenBrace))throw Error("brace");
while(!p.eat(exp.CloseBrace)){
  const lhs=parse_one_tt(p,RulePart.Pattern,sess,null,Edition.Edition2024);
  if(!p.eat(exp.FatArrow) || lhs.tag!=="Delimited")throw Error("pattern");
  const rhs=parse_one_tt(p,RulePart.Body,sess,null,Edition.Edition2024);
  if(rhs.tag!=="Delimited")throw Error("body");
  const locs=compute_locs(lhs.delimited.tts);
  console.log(name,locs.len(),rhs.delimited.tts.length);
  for(let i=0;i<locs.len();i++)console.log(locs.at(i).tag);
  if(!p.eat(exp.Semi))break;
}
if(p.token.kind!==token.Eof)throw Error("eof");

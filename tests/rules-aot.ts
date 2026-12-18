import {DUMMY_NODE_ID} from "../src/ast";
import {compile_declarative_macro} from "../output/rustc_expand/src/mbe/macro_rules.partial";
import {span} from "../src/rules";
import {Session,CompilerInput,StripTokens,new_parser_from_file} from "../src/interface";
import {Parser,Edition,token,exp} from "../src/quoted";

const [,,path]=process.argv;
const file=String(path??"examples/rules.rs");
const sess=new Session({input:CompilerInput.File(file)});
const p=await new_parser_from_file(sess.psess,file,StripTokens.Nothing,null);
if(!(p instanceof Parser) || p.parse_ident().name!=="macro_rules" || !p.eat(exp.Bang))throw Error("macro");
const ident=p.parse_ident();
const body=p.parse_delim_args();
if(body.need_semicolon()&&!p.eat(exp.Semi))throw Error("semi");
if(p.token.kind!==token.Eof)throw Error("eof");
const expander=compile_declarative_macro(sess,null,{body,macro_rules:true,eii_declaration:null},ident,span(body.dspan),DUMMY_NODE_ID,Edition.Edition2024);
for(const rule of expander.rules){
  if(rule.rhs.tag!=="Delimited")throw Error("rhs");
  console.log(expander.name.name,rule.lhs.len(),rule.rhs.delimited.tts.length);
  for(let i=0;i<rule.lhs.len();i++)console.log(rule.lhs.at(i).tag);
}

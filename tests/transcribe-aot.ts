import {transcribe} from "../output/rustc_expand/src/mbe/transcribe.partial";
import {TokenStream,Delimiter} from "../src/transcribe";
import {DUMMY_NODE_ID} from "../src/ast";
import {compile_declarative_macro,try_match_macro,NoopTracker} from "../output/rustc_expand/src/mbe/macro_rules.partial";
import {span} from "../src/rules";
import {Session,CompilerInput,StripTokens,new_parser_from_file} from "../src/interface";
import {Parser,Edition,token,exp} from "../src/quoted";
import {Crate,PathSegment,Stmt} from "../output/rustc_ast/src/ast.partial";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {Pair,Quad} from "../src/stream";
import {Token} from "../src/mbe";

const [,,path,inputPath]=process.argv;
const file=String(path??"examples/rules.rs");
const sess=new Session({input:CompilerInput.File(file)});
const p=await new_parser_from_file(sess.psess,file,StripTokens.Nothing,null);
if(!(p instanceof Parser) || p.parse_ident().name!=="macro_rules" || !p.eat(exp.Bang))throw Error("macro");
const ident=p.parse_ident();
const body=p.parse_delim_args();
if(body.need_semicolon()&&!p.eat(exp.Semi))throw Error("semi");
if(p.token.kind!==token.Eof)throw Error("eof");
const expander=compile_declarative_macro(sess,null,{body,macro_rules:true,eii_declaration:null},ident,span(body.dspan),DUMMY_NODE_ID,Edition.Edition2024);
const code=new Session({input:CompilerInput.File(String(inputPath??"examples/forward.rs"))});
const krate=await parse(code);
if(!(krate instanceof Crate))throw Error("crate");
for(const item of krate.items){
  const block=item.kind.item.body;
  if(!block)throw Error("body");
  for(const stmt of block.stmts){
    if(!(stmt instanceof Stmt) || stmt.kind.tag!=="MacCall" || !stmt.kind.data)throw Error("stmt");
    const call=stmt.kind.data.mac;
    const segments=call.path.segments;
    const last=segments[segments.length-1];
    if(!(last instanceof PathSegment) || last.ident.name!==expander.name.name)throw Error("name");
    const result=try_match_macro(code.psess,call.args.tokens,expander.rules,new NoopTracker());
    if(typeof result==="number")throw Error("unmatched");
    const rule=expander.rules.at(result.i)!;
    const rhs=rule.rhs;
    if(rhs.tag!=="Delimited")throw Error("rhs");
    const stream=transcribe(code.psess,result.named_matches,rhs.delimited,rhs.dspan,"SemiTransparent",1);
    console.log(render(stream));
  }
}

function render(stream:TokenStream):string {
  if(!(stream instanceof TokenStream))throw Error("stream");
  let text="";
  for(let i=0;i<stream.len();i++){
    const tt=stream.get(i);
    if(tt instanceof Quad){
      const inner=render(tt.fourth);
      if(tt.third===Delimiter.Brace)text+="{"+inner+"}";
      else if(tt.third===Delimiter.Parenthesis)text+="("+inner+")";
      else if(tt.third===Delimiter.Bracket)text+="["+inner+"]";
      else throw Error("delimiter");
    }else if(tt instanceof Pair && tt.first instanceof Token){
      const t=tt.first,id=t.ident(),lit=literal(t.kind);
      if(id)text+=id.id.name;
      else if(lit)text+='"'+lit.symbol+'"';
      else if(t.kind===token.Bang)text+="!";
      else if(t.kind===token.Semi)text+=";";
      else if(t.kind===token.PathSep)text+="::";
      else if(t.kind===token.Comma)text+=",";
      else throw Error("unknown token");
    }else throw Error("tree");
  }
  return text;
}
function literal(k:Token["kind"]){
  if(typeof k==="object" && "value" in k && k.tag===token.Literal)return k.value;
  return null;
}

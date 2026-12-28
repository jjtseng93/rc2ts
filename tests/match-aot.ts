import {functionItem} from "../src/ast";
import {DUMMY_NODE_ID} from "../src/ast";
import {compile_declarative_macro,try_match_macro,NoopTracker} from "../output/rustc_expand/src/mbe/macro_rules.partial";
import {span} from "../src/rules";
import {Session,CompilerInput,StripTokens,new_parser_from_file} from "../src/interface";
import {Parser,Edition,token,exp} from "../src/quoted";
import {NamedMatch,literal} from "../src/matcher";
import {Crate,PathSegment,Stmt} from "../output/rustc_ast/src/ast.partial";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {Pair} from "../src/stream";
import {Token} from "../src/mbe";

const [,,path,inputPath]=process.argv;
const file=String(path??"tests/rules.rs");
const sess=new Session({input:CompilerInput.File(file)});
const p=await new_parser_from_file(sess.psess,file,StripTokens.Nothing,null);
if(!(p instanceof Parser) || p.parse_ident().name!=="macro_rules" || !p.eat(exp.Bang))throw Error("macro");
const ident=p.parse_ident();
const body=p.parse_delim_args();
if(body.need_semicolon()&&!p.eat(exp.Semi))throw Error("semi");
if(p.token.kind!==token.Eof)throw Error("eof");
const expander=compile_declarative_macro(sess,null,{body,macro_rules:true,eii_declaration:null},ident,span(body.dspan),DUMMY_NODE_ID,Edition.Edition2024);
const code=new Session({input:CompilerInput.File(String(inputPath??"tests/forward.rs"))});
const krate=await parse(code);
if(!(krate instanceof Crate))throw Error("crate");
for(const item of krate.items){
  const block=functionItem(item.kind).body;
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
    console.log(last.ident.name,result.i,result.named_matches.size);
    for(let j=0;j<rule.lhs.len();j++){
      const loc=rule.lhs.at(j);
      if(loc.tag!=="MetaVarDecl")continue;
      const key=loc.data.bind.name;
      const value=result.named_matches.get(key);
      if(!value || !value.seq)throw Error("sequence");
      console.log(key,value.seq.length);
      for(const capture of value.seq){
        if(!(capture instanceof NamedMatch))throw Error("capture");
        const nt=capture.nt;
        if(nt instanceof Pair && nt.first instanceof Token){
          const k=literal(nt.first.kind);
          if(k)console.log(k.symbol);
        }
      }
    }
  }
}

import {Cursor,FrontmatterAllowed,validate_raw_str,RawStrError,tokenize} from "../output/rustc_lexer/src/lib";

function run(source:string){
  const guarded=Cursor.new('##"'+source+'"##tail',FrontmatterAllowed.No).guarded_double_quoted_string();
  if(!guarded||!guarded.terminated)throw Error("guard");
  const valid=validate_raw_str('br##"'+source+'"##',2);
  if(!valid.ok)throw Error("raw");
  const failed=validate_raw_str('r##"'+source+'"#',1);
  if(failed.ok)throw Error("expected error");
  const error=failed.error;
  if(error.tag!==RawStrError.NoTerminator)throw Error("missing delimiter");
  const front=tokenize("---lang\n"+source+"\n---",FrontmatterAllowed.Yes).next();
  if(!front)throw Error("front");
  console.log(guarded.token_len,error.possible_terminator_offset,front.len);
}
run(await new Response(Bun.stdin).text());

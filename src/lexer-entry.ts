import {item,matchArms,parts,top} from "./fragment";
import {groupEnd} from "./rust";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的詞法入口 "+t.slice(0,35).join(" "));
}

// The low-level lexer still rejects comments. Never treat an unsupported
// comment before an inner attribute as permission to discard that line.
export function shebang(t:Tokens) {
  const fn=item(t,"fn","strip_shebang");
  const m=fn.body.join("").match(/^ifletSome\(input_tail\)=input\.strip_prefix\(("[^"]+")\)\{letnext_non_whitespace_token=tokenize\(input_tail,FrontmatterAllowed::(\w+)\)\.map\(\|tok\|tok\.kind\)\.find\(\|tok\|\{!matches!\(tok,TokenKind::(\w+)\|TokenKind::LineComment\{doc_style:None\}\|TokenKind::BlockComment\{doc_style:None,\.\.\}\)\}\);ifnext_non_whitespace_token!=Some\(TokenKind::(\w+)\)\{returnSome\((\d+)\+input_tail\.lines\(\)\.next\(\)\.unwrap_or_default\(\)\.len\(\)\);\}\}None$/);
  check(m && Buffer.byteLength(JSON.parse(m[1]))===Number(m[5]),fn.tokens);
  const ts=[
    "export function strip_shebang(input: str): Option<usize> {",
    "    if (input.startsWith("+m[1]+")) {",
    "        let input_tail = input.slice("+m[1]+".length);",
    "        let tokens = tokenize(input_tail, FrontmatterAllowed."+m[2]+");",
    "        let next_non_whitespace_token = tokens.next()?.kind;",
    "        while (next_non_whitespace_token === TokenKind."+m[3]+") {",
    "            next_non_whitespace_token = tokens.next()?.kind;",
    "        }",
    "        if (next_non_whitespace_token !== TokenKind."+m[4]+") {",
    "            let end = input_tail.indexOf('\\n');",
    "            if (end === -1) end = input_tail.length;",
    "            else if (input_tail[end - 1] === '\\r') end--;",
    "            return "+m[5]+" + Buffer.byteLength(input_tail.slice(0, end));",
    "        }",
    "    }",
    "    return null;",
    "}"].join("\n");
  return {rs:fn.tokens.join(" "),ts};
}

function arms(t:Tokens,at:number) {
  check(t.slice(at,at+3).join("")==="matchstrip_tokens{",t.slice(at));
  return matchArms(t.slice(at+3,groupEnd(t,at+2)-1));
}

export function lexerEntry(t:Tokens) {
  const def=item(t,"enum","StripTokens"),fn=item(t,"fn","lex_token_trees"),b=fn.body;
  const variants=parts(def.body).map(v=>v.join(""));
  const [strip,keep]=arms(b,0),front=top(b,"match",1),choices=arms(b,front);
  check(strip.pattern.join("")==="StripTokens::Shebang|StripTokens::ShebangAndFrontmatter" &&
    keep.pattern.join("")==="StripTokens::Nothing" && keep.value.join("")==="{}",b);
  check(strip.value.join("")==="{ifletSome(shebang_len)=rustc_lexer::strip_shebang(src){src=&src[shebang_len..];start_pos=start_pos+BytePos::from_usize(shebang_len);}}",strip.value);
  const cases=(p:Tokens)=>parts(p,"|").map(x=>"            case "+x.join("").replace("::",".")+":").join("\n");
  check(choices.length===2 && choices[0].pattern.join("")==="StripTokens::ShebangAndFrontmatter" &&
    choices[1].pattern.join("")==="StripTokens::Shebang|StripTokens::Nothing",b.slice(front));
  const cursor=top(b,"let",front),record=top(b,"{",cursor),end=groupEnd(b,record),result=top(b,";",end+1);
  check(b.slice(cursor,record).join("")==="letcursor=Cursor::new(src,frontmatter_allowed);letmutlexer=Lexer",b.slice(cursor));
  const fields=parts(b.slice(record+1,end-1)).slice(0,6);
  check(fields.map(p=>p[0]).join()==="psess,start_pos,pos,src,cursor,override_span",b.slice(record));
  const call=b.slice(end+1,result).join("").match(/^letres=lexer\.lex_token_trees\((true|false)\)$/);
  check(call && b.slice(result).join("").includes("Ok((_open_spacing,stream))=>{ifunmatched_closing_delims.is_empty(){Ok(stream)}"),b.slice(end));
  // The translated token-tree methods throw delimiter errors immediately.
  const rs=[...def.tokens,...fn.head,"{",...b.slice(0,record+1),...fields.flatMap(f=>[...f,","]),"}",
    ...b.slice(end,result+1),"match","res","{","Ok","(","(","_open_spacing",",","stream",")",")","=>","Ok","(","stream",")","}","}"].join(" ");
  const decl="export enum StripTokens { "+variants.join(", ")+" }";
  const method=[
    '    static lex_token_trees(this: typeof import("./tokentrees.partial").Lexer, psess: ParseSess, src: str, start_pos: BytePos, override_span: Option<Span>, strip_tokens: StripTokens) {',
    "        switch (strip_tokens) {",cases(strip.pattern)+" {",
    "                let shebang_len = rustc_lexer.strip_shebang(src);",
    "                if (shebang_len !== null) {",
    "                    src = utf8(src, shebang_len);",
    "                    start_pos = start_pos + BytePos(shebang_len);",
    "                }","                break;","            }",cases(keep.pattern)+" break;","        }",
    "        let frontmatter_allowed;","        switch (strip_tokens) {",
    ...choices.map(arm=>cases(arm.pattern)+" frontmatter_allowed = rustc_lexer."+arm.value.join("").replace("::",".")+"; break;"),
    "        }",
    "        let cursor = rustc_lexer.Cursor.new(src, frontmatter_allowed);",
    "        let lexer = new this("+fields.map(f=>f.at(-1)).join(", ")+");",
    "        let res = lexer.lex_token_trees("+call[1]+");",
    "        let {open_spacing: _open_spacing, tts: stream} = res;",
    "        return stream;",
    "    }"].join("\n");
  return {rs,decl,method};
}

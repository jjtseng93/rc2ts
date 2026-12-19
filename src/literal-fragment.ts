import {numericLiterals} from "./numeric-literal";
import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的字面值 "+t.slice(0,40).join(" "));
}
function strArms(t:Tokens,prefix:string){
  const open=top(t,"{"),end=groupEnd(t,open);
  const arms=matchArms(t.slice(open+1,end-1));
  const selected=arms.filter(a=>a.pattern.join("").startsWith(prefix));
  const scalars=arms.filter(a=>["token::Bool","token::Integer","token::Float"].includes(a.pattern.join("")));
  check(scalars.map(a=>a.tokens.join("")).join("")==="token::Bool=>{assert!(symbol.is_bool_lit());LitKind::Bool(symbol==kw::True)}token::Integer=>returninteger_lit(symbol,suffix),token::Float=>returnfloat_lit(symbol,suffix),",t);
  check(selected.length===2,t);
  return {body:[...t.slice(0,open+1),...scalars.flatMap(a=>a.tokens),...selected.flatMap(a=>a.tokens),...t.slice(end-1)],selected};
}
export async function literalFragment(input?:string){
  const path="rustc_ast/src/util/literal",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["unescape_str","Span","Symbol","kw","sym","LitKind","MetaItemLit"]);
  const impl=item(t,"impl","LitKind"),from=item(impl.body,"fn","from_token_lit"),b=from.body;
  const ok=top(b,"Ok"),{body,selected:[cooked,raw]}=strArms(b.slice(ok+2,-1),"token::Str");
  check(cooked.pattern.join("")==="token::Str" && raw.pattern.join("")==="token::StrRaw(n)" &&
    b.slice(0,top(b,";")).join("")==="lettoken::Lit{kind,symbol,suffix}=lit" && b.includes("InvalidSuffix"),b);
  const code=cooked.value.slice(1,-1),start=top(code,"if"),open=top(code,"{",start);
  check(code.slice(0,start).join("")==="lets=symbol.as_str();letsymbol=" && code.includes("unescape_str") &&
    code.slice(start+1,open).join("")==="s.contains('\\\\')" && code.join("").includes("Symbol::intern(&buf)"),code);
  const emit=(v:Tokens)=>v.join("").replaceAll("::",".").replaceAll(",",", ");
  const escape=item(t,"fn","escape_string_symbol");
  const req=item(escape.body,"fn","requires_escape"),branches=matchArms(req.body.slice(4,-1));
  const [quote,ascii,rest]=branches;
  check(quote.value[0]==="true" && ascii.value[0]==="false" && rest.value[0]==="true" &&
    escape.body.join("").includes("s.as_bytes().iter().position(requires_escape)") &&
    escape.body.join("").endsWith("escaped.push_str(prefix);escaped.extend(suffix.escape_default());Symbol::intern(&escaped)"),escape.body);
  function byte(p:string[]){
    const text=p.join("");
    const hex=/^b'\\x([\da-f]{2})'$/.exec(text);
    if(hex)return "0x"+hex[1];
    check(/^b'(?:\\.|.)'$/.test(text),p);
    return text.charCodeAt(text.length-2).toString();
  }
  check(ascii.pattern.slice(1,-1).join("")==="..=",ascii.pattern);
  const low=byte(ascii.pattern.slice(0,1)),high=byte(ascii.pattern.slice(-1));
  const chars=parts(quote.pattern,"|").map(p=>"b === "+byte(p));
  source.push(escape.tokens.join(" "),impl.head.join(" ")+" { "+from.head.join(" ")+" { "+[...b.slice(0,ok+2),...body,")"].join(" ")+" } }");
  const out=['import { unescape_str, Span, Symbol, LitKind, MetaItemLit, ast, token, Result, LitError, Ok, Err, String, as_str, u8, bool, u32, u128, Option, kw, sym } from "'+modulePath(target,resolve(import.meta.dir,"literal"))+'";',"",
    "export function escape_string_symbol(symbol: Symbol): Symbol {","    let s = as_str(symbol);",
    "    function requires_escape(b: u8): bool {","        if ("+chars.join(" || ")+") return true;",
    "        if ("+low+" <= b && b <= "+high+") return false;","        return true;","    }",
    "    let position = s.as_bytes().iter().position(requires_escape);","    if (position === -1) return symbol;",
    "    let { prefix, suffix } = s.split_at(position);","    let escaped = String.with_capacity(s.len() + 1);",
    "    escaped.push_str(prefix);","    escaped.extend(suffix.escape_default());","    return Symbol.intern(escaped);","}","",
    "export function from_token_lit(lit: token.Lit): Result<LitKind, LitError> {","    let { kind, symbol, suffix } = lit;",
    "    if (suffix !== null && !token.may_have_suffix(kind)) {",
    "        return Err(LitError.InvalidSuffix(token.descr(kind), suffix));","    }",
    "    if (kind === token.Bool) {",
    '        if (symbol !== kw.True && symbol !== kw.False) throw SyntaxError("boolean literal");',
    '        return Ok(LitKind.Bool(symbol === kw.True));',"    }",
    "    if (kind === token.Integer) return integer_lit(symbol, suffix);",
    "    if (kind === token.Float) return float_lit(symbol, suffix);",
    "    if (kind === token.Str) {","        let s = as_str(symbol);",
    "        if (s.contains('\\\\')) {","            let buf = String.with_capacity(s.len());",
    "            unescape_str(s, (_, res) => {","                if (res.ok) buf.push(res.value);",
    '                else if (res.error.is_fatal()) throw SyntaxError("failed to unescape string literal");',
    "            });","            symbol = Symbol.intern(buf);","        }",
    "        return Ok("+emit(code.slice(code.lastIndexOf(";")+1))+");","    }",
    "    if (token.is_raw(kind)) {","        let n = kind.value;",
    "        return Ok("+emit(raw.value.slice(1,-1))+");","    }",'    throw SyntaxError();',"}",""];
  const meta=item(t,"impl","MetaItemLit"),create=item(meta.body,"fn","from_token_lit");
  const fields=parts(create.body.slice(4,-2));
  check(create.body.slice(0,4).join("")==="Ok(MetaItemLit{" && fields.length===4,create.body);
  source.push(meta.head.join(" ")+" { "+create.tokens.join(" ")+" }");
  out.push("export const MetaItem = {","    from_token_lit(token_lit: token.Lit, span: Span): Result<MetaItemLit, LitError> {","        return Ok({",
    ...fields.map(p=>"            "+emit(p).replace(":",": ").replace("LitKind.from_token_lit","from_token_lit").replace("?","")+","),
    "        });","    }","};","");
  out.push(...await numericLiterals(t,source));
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main){
  const {target,ts,report}=await literalFragment();
  console.log(report);
  await Bun.write(target,ts);
}

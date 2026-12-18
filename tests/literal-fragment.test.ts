import {test,expect} from "bun:test";
import {literalFragment} from "../src/literal-fragment";
import {escape_string_symbol,from_token_lit,MetaItem} from "../output/rustc_ast/src/util/literal.partial";
import {Lit,LitKind} from "../output/rustc_ast/src/token.partial";

function cooked(text:string){return from_token_lit(Lit.new(LitKind.Str,text,null)).first;}

test("the Rust byte predicate controls string escaping",async()=>{
  const {ts,target}=await literalFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_ast/src/util/literal.rs").text();
  const changed=await literalFragment(source.replace("b'\\x7e'","b'\\x7d'"));
  expect(changed.ts).toContain("b <= 0x7d");
});

test("cooked strings decode Rust escapes and preserve UTF-8 and embedded NUL",()=>{
  expect(cooked("\\u{1F469}\\u{1f3fd}\\u{200d}\\u{1f4bb} 中文\\n\\\\n\\t\\x41\\0END")).toBe("👩🏽‍💻 中文\n\\n\tA\0END");
  expect(cooked("\\u{10_FF_FF}")).toBe(String.fromCodePoint(0x10ffff));
  expect(cooked("頭\\\n \t  尾")).toBe("頭尾");
  expect(cooked("\\x7f")).toBe("\x7f");
  for(const text of ["","plain","A'B","👩🏽‍💻中文","a\nb\tc\r\0","\\","🌈\u0301","\x7f"]){
    expect(cooked(escape_string_symbol(text))).toBe(text);
  }
});

test("raw tokens with zero delimiters remain distinct and meta literals retain spelling",()=>{
  const raw=Lit.new({tag:LitKind.StrRaw,value:0},"\\n",null);
  const span={lo:4,hi:9};
  const item=MetaItem.from_token_lit(raw,span);
  expect(item.kind.second).toBe(0);
  expect(item.kind.first).toBe("\\n");
  const cooked=MetaItem.from_token_lit(Lit.new(LitKind.Str,raw.symbol,null),span);
  expect(cooked.kind.second).toBeNull();
  expect(cooked.kind.first).toBe("\n");
  expect(cooked.symbol).toBe("\\n");
  expect(cooked.span).toEqual(span);
});

test("invalid escapes and suffixes cannot become replacement characters",()=>{
  for(const text of ["\\u{110000}","\\u{d800}","\\u{_0}","\\u{}","\\u{0000000}","\\x80","\\x1","\\xfg","\\u1234","\\","\\z"]){
    expect(()=>cooked(text)).toThrow(SyntaxError);
  }
  expect(()=>from_token_lit(Lit.new(LitKind.Str,"x","f32"))).toThrow("suffix");
});

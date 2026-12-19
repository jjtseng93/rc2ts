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

test("semantic numeric literals keep all 128 bits, separate suffixes and reject invalid bases",()=>{
  const integer=(s:string,suffix:string|null=null)=>from_token_lit(Lit.new(LitKind.Integer,s,suffix));
  for(const [spelling,value] of [["0o7_7",63n],["0b1_001",9n],["0xff_",255n],["0_000",0n],["18_446_744_073_709_551_617",2n**64n+1n]] as const){
    expect(integer(spelling)).toEqual({tag:"Int",first:value,second:null});
  }
  const max=(1n<<128n)-1n;
  expect(integer(max.toString(),"u128")).toEqual({tag:"Int",first:max,second:"u128"});
  expect(integer("0x"+max.toString(16),"u128").first).toBe(max);
  for(const text of [(max+1n).toString(),"0x1"+"0".repeat(32),"0o4"+"0".repeat(42),"0b1"+"0".repeat(128)])
    expect(()=>integer(text)).toThrow("too large");
  expect(integer("1","f32")).toEqual({tag:"Float",first:"1",second:"f32"});
  expect(from_token_lit(Lit.new(LitKind.Float,"1_2.50e-2","f64"))).toEqual({tag:"Float",first:"12.50e-2",second:"f64"});
  expect(from_token_lit(Lit.new(LitKind.Bool,"false",null))).toEqual({tag:"Bool",first:false,second:null});
  for(const prefix of ["i","u"])for(const bits of ["8","16","32","64","128","size"])
    expect(integer("1",prefix+bits).second).toBe(prefix+bits);
  expect(()=>integer("0b1","f64")).toThrow("base 2");
  expect(()=>integer("12","u7")).toThrow("integer suffix");
  expect(()=>integer("1","f12")).toThrow("float suffix");
  expect(()=>from_token_lit(Lit.new(LitKind.Float,"1.0","i32"))).toThrow("float suffix");
});

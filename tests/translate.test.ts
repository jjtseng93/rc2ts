import { expect, test } from "bun:test";
import { moduleIndex } from "../src/modules";
import { hostCfg } from "../src/rust";
import { similarity } from "../src/similarity";
import { translate } from "../src/translate";

test("Hello World", () => {
  expect(translate('fn main() { println!("Hello, world!"); }')).toBe(
    'function main() {\n    console.log("Hello, world!");\n}\n\nmain();\n',
  );
});

test("comments, escapes and multiple calls", () => {
  // Keep Unicode out of raw template segments. Some Bun versions escape it
  // while transpiling the test file, changing the actual Rust input.
  const greeting = "你好";
  const source = String.raw`fn main() {
    // test
    println!("{{\"${greeting}\"}}");
    println!("a\nb")
  }`;
  expect(source).toContain("你好");
  expect(translate(source)).toContain(String.raw`console.log("{\"${greeting}\"}");
    console.log("a\nb");`);
});

test("reject unsupported input", () => {
  for (const source of ["fn main() { let x = 1; }", 'fn main() { println!("{x}"); }', "fn main() {} extra"]) {
    expect(() => translate(source)).toThrow();
  }
});

test("all Rust comment forms are trivia between main tokens without changing UTF-8 strings",()=>{
  const text="中文👩🏽‍💻 e\u0301 🇹🇼 // /*! */ /**/ ";
  const parts=["fn","main","(",")","{","println","!","(",JSON.stringify(text),")",";","}"];
  const plain=translate(parts.join(" "));
  for(const gap of ["// 中文\r\n","//// \u2028 fake();\n","/**/","/****/","/* 👩🏽‍💻 /* /* 巢狀 */ */ */"]){
    expect(translate(gap+parts.join(gap)+gap)).toBe(plain);
  }
  const docs=["//! 🧑‍🚀","/*! 模組 */","/// main","/** 👨‍👨‍👦 /* nested */ */","fn main() {",
    "//! 👨‍👩‍👧‍👦","/*! e\u0301 */","/// print","/** 🇹🇼 */",...parts.slice(5), "// EOF"].join("\r\n");
  expect(translate(docs)).toBe(plain);
  expect(plain).toContain(text);
  expect(translate('fn main(){println!("\\\"// /* */");}')).toContain('\\\"// /* */');
});

test("TS translator shares nested comment scanning and reports the original line",()=>{
  const depth=5000;
  expect(translate("/*".repeat(depth)+"🦀"+"*/".repeat(depth)+"fn main(){}")).toBe(translate("fn main(){}"));
  for(const prefix of ["/*","/**","/*!"]){
    expect(()=>translate("fn main() { } "+prefix+" 未完 /* inner */")).toThrow("未結束的 Rust 區塊註解");
  }
  expect(()=>translate("fn main(){\n/*🤔\n*/\n//行\nlet x = 0; }")).toThrow("第 5 行");
  expect(()=>translate("fn main() { println!(\"// unfinished); }")).toThrow("預期字串常值");
  expect(()=>translate("f/**/n main(){}")).toThrow();
});

test("decode Rust string escapes before formatting, never inside comments",()=>{
  const program=(text:string)=>'// \\u{not-a-scalar}\nfn main(){println!("'+text+'");}';
  expect(translate(program("/\\x2f \\u{1_F469}\\u{1f3fd}\\u{200d}\\u{1f4bb} \\u{1f1f9}\\u{1f1fc} e\\u{301} /* */")))
    .toBe(translate(program("// 👩🏽‍💻 🇹🇼 e\u0301 /* */")));
  expect(translate(program("\\u{7b}\\x7b🦀\\x7d\\u{7d}"))).toContain('console.log("{🦀}")');
  expect(translate(program("🦀\\\r\n   臺灣"))).toBe(translate(program("🦀臺灣")));
  for(const text of ["\\u{dfff}","\\u{110000}","\\u{_0}","\\x80","\\x7b"]){
    expect(()=>translate(program(text))).toThrow("第 2 行");
  }
});

test("comments between declaration tokens stay out of the syntax and cannot end a JS comment",()=>{
  const tokens=["pub","const","COUNT",":","u32","=","1",";"];
  for(let i=1;i<tokens.length;i++){
    const withComment=tokens.slice();
    withComment.splice(i,0,"// 註解👩🏽‍💻\u2028not code\u2029still here\rnext\n");
    const ts=translate(withComment.join(" "));
    expect(ts).toContain("export const COUNT: u32 = 1;");
    expect(ts).toContain("// 註解👩🏽‍💻\u2028//not code\u2029//still here\r//next");
  }
  expect(translate("/* 👋 */pub/**/const COUNT:u32=1;")).toBe(translate(tokens.join(" ")));
});

test("Rust doctests on empty modules remain comments on both compiler targets",async()=>{
  const file="compiler/rustc_thread_pool/src/compile_fail/rc_return.rs";
  const source=await Bun.file(file).text();
  for(const arch of ["arm64","x64"]){
    const index=moduleIndex("compiler","output",hostCfg(arch)),target=index.target(file);
    const emit=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined));
    const ts=emit(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain("// rustc_thread_pool::join(");
    expect(ts).toContain("const left = {}");
    expect(ts).toContain("const right = {}");
    const nested=emit("/** 🧑‍🚀\r\n/* 嗨 */ throw Error();\u2028throw Error();\n*/ mod empty {// 🦀\n}");
    expect(nested).toContain("// /* 嗨 */ throw Error();\u2028//throw Error();");
    expect(nested).toContain("// 🦀");
    const transpiler=new Bun.Transpiler({loader:"ts"});
    expect(transpiler.transformSync(nested)).toBe(transpiler.transformSync("const empty = {}"));
  }
});

import {withoutArgumentRuntime} from "../src/argument-prelude";
import { expect, test } from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import { moduleIndex } from "../src/modules";
import {InactiveCfgError} from "../src/items";
import {bootstrapUse} from "../src/use";
import { hostCfg } from "../src/rust";
import { similarity } from "../src/similarity";
import { translate } from "../src/translate";
import {buildProbe} from "./native-audit";

function run(source:string){
  const code=translate(source);
  const js=new Bun.Transpiler({loader:"ts"}).transformSync(code);
  const child=Bun.spawnSync([process.execPath,"-e",js]);
  if(child.exitCode!==0)throw Error(child.stderr.toString());
  return child.stdout.toString();
}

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
  for (const source of ["fn main() { let x = ; }", 'fn main() { println!("{x}"); }', "fn main() {} extra"]) {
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
  expect(()=>translate("fn main(){\n/*🤔\n*/\n//行\nlet x = ; }")).toThrow("第 5 行");
  expect(()=>translate("fn main() { println!(\"// unfinished); }")).toThrow("預期字串常值");
  expect(()=>translate("f/**/n main(){}")).toThrow();
});

test("standalone and module functions use the same arithmetic and output rules",()=>{
  const body=`{let mut left: i32=23; left -= 6; let right=4; println!("{}",left * right - (right + 3));}`;
  for(const prefix of ["fn main()","pub fn display()","fn other() -> ()"]){
    const ts=translate(prefix+body);
    expect(ts).toContain("type i32 = number;");
    expect(ts).toContain('console.log("%s", left * right - (right + 3));');
    expect(ts.includes("\nmain()")).toBe(prefix==="fn main()");
  }
  expect(run("fn main()"+body)).toBe("61\n");
  expect(run("fn main(){let only_a_local=1;}")).toBe("");
  expect(run("fn main(){show(8);} pub fn show(n:i32){println!(\"{}\",twice(n)+2);} fn twice(n:i32)->i32{n*2}")).toBe("18\n");
});

test("positional, captured and named format arguments preserve evaluation order",()=>{
  expect(run(`fn main() {
      let name="🧑🏽‍💻";
      println!("{{{name}}} {1} {} {1} {tail}", echo(7), echo(8), tail=echo(9),);
      println!();
    }
    fn echo(x:i32)->i32 { println!("arg {x}"); x }
  `)).toBe("arg 7\narg 8\narg 9\n{🧑🏽‍💻} 8 7 8 9\n\n");
});

test("UTF-8 locals, raw strings, reserved names and shadowing remain valid TS",()=>{
  const source=`fn main(){
    let 金額 = 0b1_010u32;
    let 金額 = 金額 /* 🥭 */ * 0x02;
    let 金額 = 金額 / 3;
    let console = "✅🇹🇼";
    let r#class = r#"a\\n 🦀"#;
    println!(r#"{console} {金額} {class} 100% %s {{}}"#);
    println!("{} {} {}",-17/3, -17%3, 金額 >= 6 && !(金額 == 0));
  }`;
  expect(run(source)).toBe("✅🇹🇼 6 a\\n 🦀 100% %s {}\n-5 -2 true\n");
});

test("comments at every token boundary work in a public function and a forward call",()=>{
  const tokens=["pub","fn","顯示","(","mut","數",":","i32",",","文字",":","&","str",")","->","(",")","{",
    "數","+=","3",";","println","!","(","\"{文字} {n} {數}\"",",","n","=","數","*","2",")",";","}"];
  for(const gap of [" ","/* 🏳️‍🌈 /* */ */","// 🦀\r\n","/** 🗻 */","/// 文件\n"]){
    expect(run(tokens.join(gap)+'\nfn main(){顯示(4,"嗨👩🏽‍💻");}')).toBe("嗨👩🏽‍💻 14 7\n");
  }
});

test("Rust chars use a single Unicode scalar and integer types constrain constants",()=>{
  expect(run(`fn main(){
    let a:char='🦀'; let b='\\u{1f600}'; let n=-128i8;
    println!("{a} {b} {n}");
  }`)).toBe("🦀 😀 -128\n");
  for(const statement of ["let x:u8=256;","let x=255u8+1;","let x:i16=-32769;","let x:u32=-1;","let x=128i8;"]){
    expect(()=>translate("fn main(){"+statement+"}")).toThrow("超出");
  }
  expect(()=>translate("fn main(){let x='👩🏽‍💻';}")).toThrow();
});

test("division and remainder with dynamic divisors never silently return Infinity or NaN",()=>{
  const defs=`fn quotient(x:i32,y:i32)->i32{x/y}
    fn remainder(mut x:i32,y:i32)->i32{x%=y; x}`;
  expect(run(defs+'fn main(){println!("{} {}",quotient(-7,3),remainder(-7,3));}')).toBe("-2 -1\n");
  for(const name of ["quotient","remainder"]){
    expect(()=>run(defs+'fn main(){println!("{}",'+name+'(7,0));}')).toThrow("RangeError");
  }
});

test("repeated shadowing keeps compact names and avoids temporaries for scalar captures",()=>{
  const count=64;
  const body=Array.from({length:count},(_,i)=>`let quantity=${i}; println!("{0} {0}",quantity);`).join("\n");
  const source="fn main(){"+body+"}";
  const ts=translate(source);
  expect(ts).not.toContain("$$");
  expect(ts).not.toContain("$arg");
  expect(run(source)).toBe(Array.from({length:count},(_,i)=>i+" "+i+"\n").join(""));
});

test("arithmetic preserves identifiers independently of output name and passes Native AOT",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-expressions-"));
  try{
    const original=await Bun.file(join(import.meta.dir,"../examples/arithmetic.rs")).text();
    for(const [source,expected] of [[original,"30\n"],
      ['fn main(){ let starting_count = 73; let adjustment = 26; println!("{}", starting_count - adjustment); }',"47\n"],
      ['fn main(){ let 單價 = 15; let 數量 = 3; println!("小計 🧾 {}", 單價 * 數量); }',"小計 🧾 45\n"]]){
      const file=join(cwd,"another-name.ts"),ts=translate(source,file);
      expect(ts).toBe(translate(source));
      expect(similarity(source,withoutArgumentRuntime(ts))).toBeGreaterThanOrEqual(0.6);
      await Bun.write(file,ts);
      const {probe,causes}=buildProbe(cwd,file,null);
      expect(causes).toBe(0);
      for(const cmd of [[process.execPath,file],[probe]]){
        const child=Bun.spawnSync(cmd);
        expect(child.exitCode).toBe(0);
        expect(child.stdout.toString()).toBe(expected);
      }
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
},30000);

test("invalid scalar statements and unsupported macro forms cannot pass as JS",()=>{
  for(const body of [
    "let x = 1; x += 1;", "let x = false + 3;", "let x = 2 / 0;",
    "let x = 2; let y = missing + x;", "let x = f(1);", "let x = 2",
    'println!("{}");', 'println!("{other}");', 'println!("{1}",1);',
    'println!("{x}",x=1,x=2);', 'println!("none",3);', 'println!("{:unknown}",1);',
    'println!("{}",globalThis.process.exit());','println!("bad {");',
  ])expect(()=>translate("fn main(){"+body+"}")).toThrow(SyntaxError);
  expect(()=>translate("fn main(){} fn main(){}")).toThrow();
  expect(()=>translate("fn main(x:i32){}")).toThrow();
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

test("comment-only modules preserve doctests without executing embedded Rust or JS",()=>{
  const source="/*! 🦀 👨‍👩‍👧‍👦\r\nfn main() { /* /* nested */ */ }\n*/\n//! text\u2028throw Error()";
  const ts=translate(source);
  expect(ts).toContain("// fn main() { /* /* nested */ */ }");
  expect(ts).toContain("//! text\u2028//throw Error()");
  expect(similarity(source,ts)).toBe(1);
  expect(run(source)).toBe("");
});

test("cfg can remove every statement, an entire crate or only part of a function",()=>{
  const translateFor=(os:string,source:string)=>translate(source,"alias.ts",
    Object.assign(bootstrapUse.bind(null),{cfg:hostCfg("arm64",os)}));
  const body='#[cfg(windows)] { println!("Windows 👋"); }';
  for(const source of [
    "fn helper(){"+body+"}",
    "fn main(){"+body+"}",
    '#![cfg(windows)] pub fn available(){}',
    '#[cfg(windows)] pub fn available(){}',
    'fn choose(){ #[cfg(windows)] println!("on"); }',
    'fn helper(){ #[cfg(windows)] let x=1; } fn second(){'+body+'}',
  ]){
    expect(()=>translateFor("linux",source)).toThrow(InactiveCfgError);
    expect(()=>translateFor("windows",source)).not.toThrow();
  }
  expect(translateFor("linux","fn empty(){}")).toContain("function empty()");
  expect(translateFor("linux","fn main(){"+body+' println!("always");}')).toBe(
    translateFor("linux",'fn main(){println!("always");}'));
  expect(translateFor("windows","fn main(){"+body+' println!("always");}')).toContain("Windows 👋");
  expect(run('fn main(){let x=2;{let x=x+3;println!("{x}");}println!("{x}");}')).toBe("5\n2\n");
});

test("only executable crate roots run main, irrespective of their source name",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-crates-"));
  try{
    const source='pub fn main() { println!("program entry"); }';
    for(const kind of ["lib","bin"]){
      const root=join(cwd,kind),file=join(root,"custom.rs");
      const target=kind==="lib"?"[lib]":"[[bin]]";
      await Bun.write(join(root,"Cargo.toml"),`[package]\nname="demo"\nversion="0.1.0"\n${target}\npath="custom.rs"\n`);
      await Bun.write(file,source);
      const index=moduleIndex(root,join(root,"out"),hostCfg());
      const code=translate(source,index.target(file),index.resolver(file,index.target(file),()=>undefined));
      expect(code.includes("\nmain()")).toBe(kind==="bin");
    }
    const root=join(cwd,"bin"),file=join(root,"custom.rs");
    const nested="pub mod api { pub fn main() {} }";
    await Bun.write(file,nested);
    const index=moduleIndex(root,join(root,"out"),hostCfg());
    expect(translate(nested,index.target(file),index.resolver(file,index.target(file),()=>undefined))).not.toContain("\nmain()");
  }finally{rmSync(cwd,{recursive:true,force:true});}
});

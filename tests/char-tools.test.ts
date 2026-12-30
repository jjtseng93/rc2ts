import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {translate} from "../src/translate";
import {compileRust} from "../src/rustc";
import {compiler,checkTool,ok} from "./tool-outputs";

const source=String.raw`use std::env;
fn transform(input: &str) -> String {
    fn advance(letter: char) -> char {
        let code = letter as u8;
        match letter {
            '0'..='8' | 'a'..'z' => (code + 1) as char,
            'A'..='Y' => (code + 1) as char,
            '9' | 'Z' | 'z' => '!',
            '🦀'..='🦉' => '好',
            _ => letter,
        }
    }
    input.chars().map(advance).collect()
}
fn main() {
    let args: Vec<String> = env::args().collect();
    for word in &args[1..] {
        let output = transform(word);
        println!("{}", output);
    }
}
#[test]
fn punctuation() {
    assert_eq!(transform("9zZ"), "!!!");
}
#[test]
fn verify_examples() {
    let result = (10i32..13).map(|n| format!("{}", n)).all(|item| {
        let next = transform(&item[..]);
        next != item
    });
    assert!(result);
}
`;

test("local functions and character range patterns map Unicode scalars in both backends",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-characters-"));
  try{
    const native=compiler(dir);
    const edge="🌍🦂🦊🦀\uE000𐀀𝄞e\u0301👨‍👨‍👦";
    const input="aB80:🦉".repeat(1000);
    await checkTool(dir,native,"characters",source,[
      {args:["",edge,"azAZ019中文🦀𐐀"],out:"\n🌍好🦊好\uE000𐀀𝄞f\u0301👨‍👨‍👦\nb!B!12!中文好𐐀\n"},
      {args:[input],out:"bC91:好".repeat(1000)+"\n"}
    ]);
    const ts=await Bun.file(join(dir,"jit","characters.ts")).text();
    expect(ts).toContain("function advance(letter: char)");
    expect(ts).toContain(".map(advance).collect()");
    expect(ts).toContain("function verify_examples()");
    await Bun.write(join(dir,"suite.ts"),ts+"\npunctuation();\nverify_examples();\n");
    expect(ok(dir,[process.execPath,join(dir,"suite.ts")])).toBe("");
    for(const bad of [
      source.replace("'0'..='8'","'8'..='0'"),
      source.replace("let output = transform(word);","let output = advance('a');"),
      source.replace("let code = letter as u8;","let code = input.len();")
    ]){
      expect(()=>translate(bad)).toThrow();
      const file=join(dir,"invalid.rs");
      await Bun.write(file,bad);
      await expect(compileRust(file)).rejects.toThrow();
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
});

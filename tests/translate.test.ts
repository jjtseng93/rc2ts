import { expect, test } from "bun:test";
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

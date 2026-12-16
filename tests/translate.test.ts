import { expect, test } from "bun:test";
import { translate } from "../src/translate";

test("Hello World", () => {
  expect(translate('fn main() { println!("Hello, world!"); }')).toBe(
    'function main() {\n    console.log("Hello, world!");\n}\n\nmain();\n',
  );
});

test("comments, escapes and multiple calls", () => {
  const source = String.raw`fn main() {
    // test
    println!("{{\"你好\"}}");
    println!("a\nb")
  }`;
  expect(translate(source)).toContain(String.raw`console.log("{\"你好\"}");
    console.log("a\nb");`);
});

test("reject unsupported input", () => {
  for (const source of ["fn main() { let x = 1; }", 'fn main() { println!("{x}"); }', "fn main() {} extra"]) {
    expect(() => translate(source)).toThrow();
  }
});

import {functionItem} from "../src/ast";
import {expect,test} from "bun:test";
import {passesFragment} from "../src/passes-fragment";
import {Session,CompilerInput} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {Crate} from "../output/rustc_ast/src/ast.partial";

test("parse pass regenerates timing and parser options from upstream",async()=>{
  const {target,ts}=await passesFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const input=await Bun.file("compiler/rustc_interface/src/passes.rs").text();
  const changed=await passesFragment(input.replace('"parse_crate"','"parse_input"')
    .replace("StripTokens::ShebangAndFrontmatter","StripTokens::Nothing"));
  expect(changed.ts).toContain('sess.time("parse_input"');
  expect(changed.ts).toContain("instr.file, StripTokens.Nothing");
  expect(changed.ts).toContain("instr.input, StripTokens.ShebangAndFrontmatter");
});

test("interface parse dispatch preserves AST and session source map",async()=>{
  const path="tests/fixtures/hello.rs";
  const sess=new Session({input:CompilerInput.File(path)});
  const krate=await parse(sess);
  expect(krate).toBeInstanceOf(Crate);
  expect(sess.timings.has("parse_crate")).toBeTrue();
  expect(sess.psess.source_map().lookup_source_file(0).name).toEndWith(path);
  const input=CompilerInput.Str("<stdin>",await Bun.file(path).text());
  expect(await parse(new Session({input}))).toEqual(krate);
  expect(functionItem(krate.items[0].kind).ident.name).toBe("main");
});

test("unsupported command-line attributes and malformed input fail explicitly",async()=>{
  const sess=new Session({input:CompilerInput.Str("<stdin>","fn main() {}")});
  sess.opts.unstable_opts.crate_attr.push("no_std");
  await expect(parse(sess)).rejects.toThrow("unsupported -Zcrate-attr");
  await expect(parse(new Session({input:CompilerInput.Str("bad","fn main() {")}))).rejects.toThrow();
});

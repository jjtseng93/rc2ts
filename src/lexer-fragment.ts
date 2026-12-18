import {shebang} from "./lexer-entry";
import {rustTokens} from "./rust";
import { resolve } from "node:path";
import { functionFragment } from "./fragment";
import { moduleIndex } from "./modules";
import { checkSimilarity } from "./similarity";
import { translate } from "./translate";

export async function lexerFragment() {
  const root = resolve(import.meta.dir, "../compiler");
  const output = resolve(import.meta.dir, "../output");
  const file = resolve(root, "rustc_lexer/src/lib.rs");
  const target = resolve(output, "rustc_lexer/src/lib.partial.ts");
  const resolver = moduleIndex(root, output).resolver(file, target, () => undefined);
  const declarations = ["frontmatter", "line_comment", "block_comment", "single_quoted_string",
    "number", "lifetime_or_char", "raw_double_quoted_string"];
  const input = await Bun.file(file).text();
  const strip = shebang(rustTokens(input));
  const fragment = functionFragment(input, [
    "strip_shebang", "validate_raw_str", "guarded_double_quoted_string",
    "raw_string_unvalidated", "eat_decimal_digits", "eat_hexadecimal_digits", "eat_float_exponent",
  ], declarations);
  const ts = translate(fragment, target, resolver, new Set(declarations))+"\n"+strip.ts+"\n";
  const report = checkSimilarity("rustc_lexer/src/lib.rs 片段", fragment+"\n"+strip.rs, ts);
  return { target, report, ts: "// Partial translation by rc2ts. Unsupported methods throw.\n" + ts };
}

if (import.meta.main) {
  const { target, report, ts } = await lexerFragment();
  console.log(report);
  await Bun.write(target, ts);
}

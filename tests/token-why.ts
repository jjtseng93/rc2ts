// Compare reads of the actual generated TokenKind. Supply matching AOT_BUN and AOT_WHY.
import { mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { translate } from "../src/translate";
import { checkSimilarity } from "../src/similarity";

const bun = process.env.AOT_BUN || process.execPath;
const why = process.env.AOT_WHY;
const source = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
const start = source.indexOf("pub enum TokenKind {");
if (start < 0) throw Error("TokenKind not found");
const rs = source.slice(start, source.indexOf("\n}", start) + 2);
const target = import.meta.dir + "/../output/rustc_lexer/src/lib.ts";
console.log(checkSimilarity("TokenKind", rs, translate(rs, target)));

const probes = {
  translated: `
pub fn score(k: TokenKind) -> u32 {
    match k {
        TokenKind::Plus => 36,
        TokenKind::Ident => 4,
        TokenKind::BlockComment { terminated, .. } => if terminated { 100 } else { 101 },
        TokenKind::Literal { suffix_start, .. } => suffix_start,
        _ => 0,
    }
}`,
  repeated: `if (k.tag === TokenKind.BlockComment) return k.terminated ? 100 : 101;
  if (k.tag === TokenKind.Literal) return k.suffix_start;
  return -1;`,
  cached: `const tag = k.tag;
  if (tag === TokenKind.BlockComment) return k.terminated ? 100 : 101;
  if (tag === TokenKind.Literal) return k.suffix_start;
  return -1;`,
  singleSwitch: `switch (k.tag) {
    case TokenKind.BlockComment: return k.terminated ? 100 : 101;
    case TokenKind.Literal: return k.suffix_start;
    default: return -1;
  }`,
};

function run(...cmd: string[]) {
  const p = Bun.spawnSync(cmd);
  if (!p.success) throw Error(p.stdout.toString() + p.stderr.toString());
  return p.stdout.toString().trim();
}

console.log(run(bun, "--revision"));
const dir = mkdtempSync(resolve(".token-why-"));
try {
  for (const [name, body] of Object.entries(probes)) {
    const exe = dir + "/" + name;
    const file = exe + ".ts";
    const ir = exe + ".ir";
    const module = name === "translated" ? translate(rs + body, file) : translate(rs, file) + `
function score(k: TokenKind) {
  if (typeof k === 'number') return k;
  ${body}
}
`;
    await Bun.write(file, module + `
enum DocStyle {Outer, Inner}
type LiteralKind = { terminated: boolean };
const inputs: TokenKind[] = [TokenKind.Plus, TokenKind.Ident, {tag:TokenKind.BlockComment, doc_style:null, terminated:true},{tag:TokenKind.Literal,kind:{terminated:true},suffix_start:15}];
let sum=0;
for (let i=0;i<inputs.length;i++) sum+=score(inputs[i]);
console.log(sum);
`);
    const report = run(bun, "compile", "--no-script", "--explain=json", "--aot-out=" + ir, file, "--outfile", exe);
    const sum = run(exe);
    unlinkSync(exe);
    if (sum !== "155") throw Error(name + ": unexpected sum " + sum);
    console.log(name, sum, report);
    if (why) {
      console.log(run(why, ir, "first-escapes"));
      console.log(run(why, ir, "origins").split("\n").filter(s => /^f1 access /.test(s)).join("\n"));
      console.log(run(why, ir, "why-gone", "f1.parameter0"));
    }
  }
} finally {
  rmSync(dir, {recursive: true, force: true});
}

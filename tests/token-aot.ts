// Run with Bun. Set AOT_BUN to select an AOT-enabled Bun, CPU to pin the probes.
import { mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const bun = process.env.AOT_BUN || process.execPath;
const names = ["string", "number", "mixed", "flat"] as const;
type Mode = typeof names[number];

// Hello World including trivia, followed by extra block comments and strings.
// The input is already tokenized. No lexer or source decoding is timed.
const sample = [
  ["Ident", 2], ["Whitespace", 1], ["Ident", 4], ["OpenParen", 1],
  ["CloseParen", 1], ["Whitespace", 1], ["OpenBrace", 1], ["Whitespace", 5],
  ["Ident", 7], ["Bang", 1], ["OpenParen", 1], ["Literal", 15, true],
  ["CloseParen", 1], ["Semi", 1], ["Whitespace", 1], ["CloseBrace", 1],
  ["Whitespace", 1], ["BlockComment", 8, true], ["BlockComment", 5, false],
  ["Literal", 3, false],
] as const;
const kinds = [...new Set(sample.map(t => t[0]))];
const size = sample.length * 500;
const iterations = 100;

function program(mode: Mode) {
  const flat = mode === "flat";
  const mixed = mode === "mixed";
  const variants = kinds.map(k => mode === "string" ? k + ' = "' + k + '"' : k);
  const unit = kinds.filter(k => k !== "Literal" && k !== "BlockComment").map(k => "K." + k).join(" | ");
  const kind = flat ? "K" : [
    mixed ? unit : "{tag: " + unit + "}",
    "{tag: K.BlockComment; terminated: boolean}",
    "{tag: K.Literal; terminated: boolean; suffix: number}",
  ].join(" | ");
  const rows = sample.map(([k, len, done]) => {
    const tag = "K." + k;
    const payload = done === undefined ? "" : ", terminated: " + done + (k === "Literal" ? ", suffix: " + len : "");
    if (flat) return `{kind: ${tag}, len: ${len}, terminated: ${!!done}, suffix: ${k === "Literal" ? len : 0}}`;
    const value = mixed && done === undefined ? tag : `{tag: ${tag}${payload}}`;
    return `{kind: ${value}, len: ${len}}`;
  });
  const fields = flat ? "t" : "k";
  const tag = flat ? "t.kind" : "k.tag";
  const branch = mixed ? "if (typeof k === 'number') return base + unitScore(k);" : "";
  return `
enum K { ${variants.join(", ")} }
type Token = {kind: ${kind}; len: number${flat ? "; terminated: boolean; suffix: number" : ""}};
function make(i: number): Token {
  switch (i % ${sample.length}) {
    ${rows.map((row,i) => "case " + i + ": return " + row + ";").join("\n    ")}
    default: throw new Error("bad input");
  }
}
function unitScore(k: K): number {
  switch (k) {
    ${kinds.map((k,i) => "case K." + k + ": return " + (i+1) + ";").join("\n    ")}
    default: throw new Error("bad tag");
  }
}
function score(t: Token): number {
  const base = t.len * 17;
  ${flat ? "" : "const k = t.kind;"}
  ${branch}
  if (${tag} === K.Literal) return base + ${fields}.suffix + (${fields}.terminated ? 41 : 43);
  if (${tag} === K.BlockComment) return base + (${fields}.terminated ? 47 : 53);
  ${mixed ? 'throw new Error("bad payload");' : "return base + unitScore(" + tag + ");"}
}
function run(rounds: number) {
  let build = 0, scan = 0, stream = 0, sum = 0, direct = 0;
  for (let r = 0; r < rounds; r++) {
    const begin = Bun.nanoseconds();
    const tokens: Token[] = [];
    for (let i = 0; i < ${size}; i++) tokens.push(make(i+r));
    const built = Bun.nanoseconds();
    for (let i = 0; i < tokens.length; i++) sum += score(tokens[i]);
    const read = Bun.nanoseconds();
    for (let i = 0; i < ${size}; i++) direct += score(make(i+r));
    const end = Bun.nanoseconds();
    build += built - begin;
    scan += read - built;
    stream += end - read;
  }
  if (sum !== direct) throw new Error("stream mismatch");
  if (rounds === ${iterations}) console.log(build, scan, stream, sum);
}
run(20);
run(${iterations});
`;
}

function run(args: string[]) {
  const p = Bun.spawnSync(args);
  const log = p.stdout.toString() + p.stderr.toString();
  if (p.exitCode !== 0) throw new Error(log);
  return log.trim();
}
const dir = mkdtempSync(resolve(".token-aot-"));
try {
  console.log(run([bun, "--revision"]));
  const samples = names.map(() => [[], [], []] as number[][]);
  for (const mode of names) {
    const exe = dir + "/" + mode;
    await Bun.write(exe + ".ts", program(mode));
    const log = run([bun, "compile", "--no-script", "--explain=json", exe + ".ts", "--outfile", exe]);
    console.log(mode, log.split("\n").filter(l => l.startsWith("{")).join("\n"));
  }
  const expected = sample.reduce((total, [k,len,done]) => total + len*17 + (
    k === "Literal" ? len + (done ? 41 : 43) : k === "BlockComment" ? (done ? 47 : 53) : kinds.indexOf(k)+1
  ), 0) * size / sample.length * iterations;
  for (let r = 0; r < 8; r++) {
    for (let j = 0; j < names.length; j++) {
      const i = (r + j) % names.length;
      const cmd = [dir + "/" + names[i]];
      if (process.env.CPU) cmd.unshift("taskset", "-c", process.env.CPU);
      const values = run(cmd).split(/\s+/).map(Number);
      if (values[3] !== expected) throw new Error(names[i] + " checksum mismatch: " + values);
      for (let k = 0; k < 3; k++) samples[i][k].push(values[k] / size / iterations);
    }
  }
  console.log("checksum", expected, "ns/token median [min,max]: build, scan, stream");
  for (const [i, mode] of names.entries()) {
    console.log(mode, ...samples[i].map(values => {
      const a = values.sort((x,y) => x-y);
      return ((a[3]+a[4])/2).toFixed(2) + " [" + a[0].toFixed(2) + "," + a[7].toFixed(2) + "]";
    }));
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

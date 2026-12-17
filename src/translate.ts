import { resolve } from "node:path";
import type { ResolveUse } from "./use";
import { modulePath } from "./modules";
import { translateItems } from "./items";

// Only accept the small Rust grammar that this version can translate completely.
export function translate(source: string, target = "main.ts", resolveUse?: ResolveUse): string {
  // Crate-level language gates don't introduce bindings. Only consume a
  // leading list here when it precedes an import or module declaration.
  if (source.includes("#![feature")) {
    const prefix=/\s+|\/\/[^\n]*\n|#!\[feature\(\s*\w+(?:\s*,\s*\w+)*\s*,?\s*\)\]/y;
    let at=0,head="";
    for (let part=prefix.exec(source);part;part=prefix.exec(source)) {
      at=prefix.lastIndex;
      if (!part[0].startsWith("#")) head+=part[0];
    }
    if (/^(?:use|mod)\s/.test(source.slice(at))) source=head+source.slice(at);
  }
  if (/^(?:\s|\/\/[^\n]*\n)*(?:include!|cfg_select!|(?:\w+\s*::\s*)+\w+\s*!|(?:pub|const)\b|(?:use|mod|extern\s+crate)\s+|#!?\[(?:allow|deny|warn|expect|forbid|derive|path|cfg|cfg_attr|doc)\b)/.test(source)) {
    const path = modulePath(target, resolve(import.meta.dir, "compat"));
    return translateItems(source, path, resolveUse);
  }
  let offset = 0;
  const lines = ["function main() {"];

  function fail(message: string): never {
    const line = source.slice(0, offset).split("\n").length;
    throw new SyntaxError(`第 ${line} 行：${message}`);
  }

  function take(pattern: RegExp): string | undefined {
    const trivia = /(?:\s+|\/\/[^\n]*)*/y;
    trivia.lastIndex = offset;
    trivia.exec(source);
    offset = trivia.lastIndex;
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    if (!match) return undefined;
    offset = pattern.lastIndex;
    return match[0];
  }

  function expect(token: string) {
    take(/(?:\w+|[^\s])/y) === token || fail(`預期 ${token}`);
  }

  for (const token of ["fn", "main", "(", ")", "{"]) expect(token);
  while (!take(/}/y)) {
    expect("println");
    expect("!");
    expect("(");
    const literal = take(/"(?:[^"\\]|\\[\s\S])*"/y) ?? fail("預期字串常值");
    const message = decodeString(literal.slice(1, -1), fail);
    expect(")");
    lines.push(`    console.log(${JSON.stringify(message)});`);
    if (!take(/;/y)) {
      expect("}");
      break;
    }
  }
  if (take(/[\s\S]/y)) fail("只支援單一 fn main()");
  return [...lines, "}", "", "main();", ""].join("\n");
}

function decodeString(value: string, fail: (message: string) => never): string {
  const escapes: Record<string, string> = {
    n: "\n", r: "\r", t: "\t", "0": "\0", '"': '"', "'": "'", "\\": "\\",
  };
  return value.replace(/\\[\s\S]|{{|}}|[{}]/g, (part) => {
    if (part.startsWith("\\")) return escapes[part[1]] ?? fail("不支援的跳脫字元");
    if (part.length === 1) fail("目前不支援 println! 格式化參數");
    return part[0];
  });
}

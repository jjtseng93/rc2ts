// Rust attributes can contain nested brackets, comments and quoted delimiters.
function normalize(text: string, rust: boolean): string[] {
  const literal = rust
    ? /(?:b|c)?r(#{0,255})"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\(?:u\{[\da-fA-F_]+\}|x[\da-fA-F]{2}|.)|[^'\\])'/uy
    : /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/y;
  const parts: string[] = [];
  const attribute = /#\s*!?\s*\[/y;
  let brackets = 0;
  for (let i = 0; i < text.length;) {
    if (text.startsWith("//", i)) {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end + 1;
    } else if (text.startsWith("/*", i)) {
      i += 2;
      let depth = 1;
      while (depth && i < text.length) {
        if (rust && text.startsWith("/*", i)) { depth++; i += 2; }
        else if (text.startsWith("*/", i)) { depth--; i += 2; }
        else i++;
      }
    } else {
      if (rust && !brackets && text[i] === "#") {
        attribute.lastIndex = i;
        if (attribute.test(text)) {
          brackets = 1;
          i = attribute.lastIndex;
          continue;
        }
      }
      literal.lastIndex = i;
      const token = literal.exec(text)?.[0] ?? String.fromCodePoint(text.codePointAt(i)!);
      if (!brackets) parts.push(token);
      else if (token === "[") brackets++;
      else if (token === "]") brackets--;
      i += token.length;
    }
  }
  if (brackets) throw new Error("Rust attribute 缺少結尾 ]，無法計算相似度");
  return Array.from(parts.join("").replace(/\s/g, ""));
}

export function similarity(rs: string, ts: string) {
  const a = normalize(rs, true);
  const b = normalize(ts, false);
  const length = Math.max(a.length, b.length);
  const row = Uint32Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, diagonal + Number(a[i-1] !== b[j-1]));
      diagonal = up;
    }
  }
  return length ? 1 - row[b.length] / length : 1;
}

export function checkSimilarity(path: string, rs: string, ts: string) {
  const score = similarity(rs, ts);
  const report = `${path} 相似度 ${(100 * score).toFixed(2)}%`;
  if (score < 0.6) throw new Error(`${report} 低於 60%，停止翻譯，未寫入此檔`);
  return report;
}

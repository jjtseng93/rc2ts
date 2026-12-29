export function identifierToken(token:string|undefined) {
  return token!==undefined && /^(?:r#)?[\p{ID_Start}_]\p{ID_Continue}*$/u.test(token);
}

// Keep raw tokens through parsing so r#use cannot start a directive.
// Strip the prefix only when comparing or storing identifier names.
export function identifierName(token:string) {
  if (!token?.startsWith("r#") || !identifierToken(token)) return token;
  const name=token.slice(2);
  if (["_","crate","self","Self","super"].includes(name)) throw new SyntaxError("不可使用原始識別字 "+token);
  return name;
}

export const closers = new Map([["{","}"], ["[","]"], ["(",")"]]);
export function groupEnd(tokens: string[], start: number): number {
  const expected = closers.get(tokens[start]);
  if (!expected) throw new SyntaxError("預期開括號");
  let depth = 1;
  for (let i = start+1; i < tokens.length; i++) {
    if (tokens[i] === tokens[start]) depth++;
    if (tokens[i] === expected && --depth === 0) return i+1;
  }
  throw new SyntaxError("未結束的 " + tokens[start]);
}

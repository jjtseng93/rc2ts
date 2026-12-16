// Resolve forward references such as TokenKind::Literal.kind before rendering.
function enumLayouts(tokens: string[]) {
  const layouts = new Map<string, "mixed" | "payload">();
  const code = tokens.filter(token => !token.startsWith("//"));
  for (let i = 0; i < code.length; i++) {
    if (code[i] !== "enum" || code[i + 2] !== "{") continue;
    const name = code[i + 1];
    let units = false, fields = false;
    i += 3;
    while (i < code.length && code[i] !== "}") {
      i++;
      if (code[i] === "{") {
        fields = true;
        while (i < code.length && code[i] !== "}") i++;
        i++;
      } else {
        units = true;
        if (code[i] === "=") i += 2;
      }
      if (code[i] === ",") i++;
    }
    if (fields) layouts.set(name, units ? "mixed" : "payload");
  }
  return layouts;
}

// A small subset of Rust items: enums and functions with tail if expressions.
export function translateItems(source: string, compatPath: string): string {
  const tokens = source.match(/\/\/[^\n]*|'\\u\{[\da-fA-F]{1,6}\}'|"[^"\\\n]*"|'(?:\\[nrt0'\\]|[^'\\\n])'|::|->|=>|\.\.|&&|\|\||==|!=|[a-zA-Z_]\w*|\d+|\S/gu) ?? [];
  let pos = 0;
  const peek = () => tokens[pos];
  const take = (s: string) => {
    if (peek() !== s) return false;
    pos++;
    return true;
  };
  function expect(s: string) {
    if (!take(s)) throw new SyntaxError(`預期 ${s}，讀到 ${peek() ?? "檔案結尾"}`);
  }
  function ident(): string {
    if (!/^[a-zA-Z_]\w*$/.test(peek() ?? "")) throw new SyntaxError("預期識別字");
    return tokens[pos++];
  }

  const prelude = new Set<string>();
  const imports = new Set<string>();
  const iterators = new Set<string>();
  const layouts = enumLayouts(tokens);
  const paramsByName = new Map<string, string>();
  const items: string[] = [];
  function type(): string {
    if (take("impl")) {
      if (take("FnMut")) {
        expect("(");
        const arg = type();
        sequence(")", "->");
        return `(c: ${arg}) => ${type()}`;
      }
      for (const token of ["Iterator", "<", "Item", "="]) expect(token);
      const item = type();
      expect(">");
      imports.add("type FromFn");
      return `FromFn<${item}>`;
    }
    if (take("&")) {
      if (take("'")) expect("a");
      expect("str");
      imports.add("str");
      return "str";
    }
    const name = ident();
    if (name === "bool") prelude.add("type bool = boolean;");
    if (name === "char") prelude.add("type char = string;");
    if (name === "Chars") lifetime();
    if (["u32", "u8", "usize", "Chars"].includes(name)) imports.add("type " + name);
    if (name === "Option") {
      prelude.add("type Option<T> = T | null;");
      expect("<");
      const inner = type();
      expect(">");
      return `Option<${inner}>`;
    }
    return layouts.get(name) === "payload" ? name + "Value" : name;
  }

  function path(): string {
    let name = ident();
    while (take("::")) name += "." + ident();
    return name;
  }

  function callArgs(): string {
    const args: string[] = [];
    while (!take(")")) {
      args.push(atom());
      if (!take(",")) {
        expect(")");
        break;
      }
    }
    return "(" + args.join(", ") + ")";
  }

  function atom(): string {
    if (take("|")) {
      const arg = ident();
      expect("|");
      return arg + " => (" + taggedLiteral() + ")";
    }
    if (take("!")) return "!" + atom();
    if (peek()?.startsWith('"') && tokens[pos + 1] !== ".") return tokens[pos++];
    if (take('""')) {
      sequence(".", "chars", "(", ")");
      imports.add("str");
      return 'str("").chars()';
    }
    if (/^\d+$/.test(peek() ?? "")) return tokens[pos++];
    if (isChar(peek())) return character();
    const name = path();
    if (name === "None") return "null";
    if (name === "Some") {
      expect("(");
      const value = atom();
      expect(")");
      if (value === "null") throw new SyntaxError("不支援巢狀 Option");
      return value;
    }
    let value = name;
    if (take("(")) {
      if (name === "memchr.memchr") imports.add("memchr");
      if (name === "unicode_ident.is_xid_start" || name === "unicode_ident.is_xid_continue") {
        imports.add("unicode_ident");
      }
      value += callArgs();
    }
    while (peek() === "." || peek() === "[") {
      if (take("[")) {
        if (!value.endsWith(".as_str()") && paramsByName.get(value) !== "&") {
          throw new SyntaxError("只支援字串的 UTF-8 切片");
        }
        const offset = atom();
        sequence("..", "]");
        imports.add("str");
        value = `str(${value}, ${offset})`;
        continue;
      }
      expect(".");
      const member = ident();
      if (member === "all" && !iterators.has(name)) throw new SyntaxError("預期字元迭代器");
      if (member === "as_bytes" && (value.endsWith(".as_str()") || paramsByName.get(value) === "&")) {
        imports.add("str");
        value = `str(${value})`;
      }
      value += "." + (member === "starts_with" ? "startsWith" : member) + (take("(") ? callArgs() : "");
    }
    return value;
  }

  function condition(bindings?: string[]): string {
    let result: string;
    if (take("let")) {
      expect("Some");
      expect("(");
      const binding = ident();
      expect(")");
      expect("=");
      const source = ident();
      if (take(".")) {
        if (!bindings || !iterators.has(source) || binding === source) {
          throw new SyntaxError("目前只支援條件開頭的字元迭代器綁定");
        }
        expect("next");
        expect("(");
        expect(")");
        bindings.push("const " + binding + " = " + source + ".next();");
      } else if (binding !== source) {
        throw new SyntaxError("目前只支援同名 Option 綁定");
      }
      result = binding + " !== null";
    } else {
      result = atom();
      if (take("==")) result += " === " + atom();
      else if (take("!=")) result += " !== " + atom();
    }
    if (take("&&")) return result + " && " + condition();
    if (take("||")) return result + " || " + condition();
    return result;
  }

  function matchesChars(): string {
    expect("!");
    expect("(");
    const subject = ident();
    expect(",");
    const tests: string[] = [];
    while (true) {
      while (peek()?.startsWith("//")) pos++;
      if (tests.length && take(")")) break;
      if (tests.length) expect("|");
      else take("|");
      const ch = peek();
      if (!ch?.startsWith("'\\u{")) throw new SyntaxError("matches! 目前只支援 Unicode 字元選項");
      pos++;
      tests.push(ch);
    }
    return "return [" + tests.join(", ") + "].includes(" + subject + ");";
  }

  // Only disjoint, qualified variants and a final wildcard. Read the tag once.
  function matchTail(indent: string): string {
    const subject = ident();
    const name = paramsByName.get(subject);
    if (!name || !layouts.has(name)) throw new SyntaxError("match 需要同檔帶資料的列舉參數");
    expect("{");
    const units: string[] = [], payloads: string[] = [];
    while (!take("_")) {
      expect(name);
      expect("::");
      const variant = ident();
      const object = take("{");
      const fields: string[] = [];
      if (object) {
        while (!take("}")) {
          if (take("..")) { expect("}"); break; }
          const field = ident();
          if (field === subject) throw new SyntaxError("match 欄位遮蔽參數");
          fields.push(field);
          if (!take(",")) { expect("}"); break; }
        }
      }
      expect("=>");
      const code = tail(indent + "        ");
      const lines = object ? payloads : units;
      lines.push(object ? `case ${name}.${variant}: {` : `if (${subject} === ${name}.${variant}) {`);
      if (fields.length) lines.push(`    const { ${fields.join(", ")} } = ${subject};`);
      lines.push("    " + code, "}");
      expect(",");
    }
    expect("=>");
    const fallback = tail(indent);
    take(",");
    expect("}");
    const out: string[] = [];
    if (payloads.length) {
      if (layouts.get(name) === "mixed") {
        out.push(`if (typeof ${subject} === "number") {`);
        out.push(...units.map(line => "    " + line), "    " + fallback, "}");
      }
      out.push(`switch (${subject}.tag) {`, ...payloads.map(line => "    " + line), "}");
    } else out.push(...units);
    return [...out, fallback].join("\n" + indent);
  }

  function tail(indent: string): string {
    if (peek() === "std" && tokens[pos + 1] === "::") {
      for (const token of ["std", "::", "iter", "::", "from_fn", "(", "move", "||"]) expect(token);
      imports.add("std");
      const body = block(indent);
      expect(")");
      return "return std.iter.from_fn(() => " + body + ");";
    }
    if (take("match")) return matchTail(indent);
    if (take("matches")) return matchesChars();
    if (!take("if")) return "return " + condition() + ";";
    const bindings: string[] = [];
    const test = condition(bindings);
    const yes = block(indent);
    expect("else");
    const no = peek() === "if" ? tail(indent) : block(indent);
    if (no.startsWith("const ")) throw new SyntaxError("不支援 else if 中的迭代器綁定");
    return [...bindings, `if (${test}) ${yes} else ${no}`].join("\n" + indent);
  }

  function block(indent: string): string {
    expect("{");
    const inner = indent + "    ";
    const lines = ["{"];
    while (peek()?.startsWith("//")) lines.push(inner + tokens[pos++]);
    while (take("let")) {
      const mutable = take("mut");
      const local = ident();
      expect("=");
      let value = atom();
      expect(";");
      if (value.endsWith(".chars()")) {
        imports.add("str");
        iterators.add(local);
        value = "str(" + value.slice(0, -8) + ").chars()";
      }
      lines.push(inner + (mutable ? "let " : "const ") + local + " = " + value + ";");
    }
    lines.push(inner + tail(inner), indent + "}");
    expect("}");
    return lines.join("\n");
  }

  function namedFields(isStruct: boolean): string[] {
    const indent = isStruct ? "    " : "        ";
    const fields: string[] = [];
    while (!take("}")) {
      if (peek()?.startsWith("//")) {
        fields.push(indent + tokens[pos++]);
        continue;
      }
      if (isStruct) expect("pub");
      const field = ident();
      if (!isStruct && field === "tag") throw new SyntaxError("欄位 tag 與變體標籤衝突");
      expect(":");
      const ty = type();
      const comma = take(",");
      fields.push(`${indent}${field}: ${ty}${comma ? "," : ""}`);
      if (!comma) {
        expect("}");
        break;
      }
    }
    if (!fields.length) throw new SyntaxError("不支援空結構");
    return fields;
  }

  function structItem(): string {
    const name = ident();
    expect("{");
    return [`export interface ${name} {`, ...namedFields(true), "}"].join("\n");
  }

  function enumItem(): string {
    const name = ident();
    const variants: { name: string; docs: string[]; fields: string[]; value?: number }[] = [];
    expect("{");
    while (!take("}")) {
      const docs: string[] = [];
      while (peek()?.startsWith("//")) docs.push("    " + tokens[pos++]);
      const variant = ident();
      const fields = take("{") ? namedFields(false) : [];
      let value: number | undefined;
      if (take("=")) {
        if (!/^\d+$/.test(peek() ?? "")) throw new SyntaxError("列舉值僅支援十進位整數");
        value = Number(tokens[pos++]);
        if (!Number.isSafeInteger(value)) throw new SyntaxError("列舉值超出安全整數範圍");
      }
      variants.push({ name: variant, docs, fields, value });
      if (!take(",")) {
        expect("}");
        break;
      }
    }
    const layout = layouts.get(name);
    if (layout && variants.some(v => v.value !== undefined)) {
      throw new SyntaxError("帶資料的列舉尚不支援指定數值");
    }
    if (layout === "payload") {
      imports.add("type Tagged");
      const lines = [`export enum ${name} {`];
      for (const [i, v] of variants.entries()) {
        lines.push(...v.docs, "    " + v.name + (i === variants.length - 1 ? "" : ","));
      }
      lines.push("}", "", `export type ${name}Value = Tagged<typeof ${name}, {`);
      for (const v of variants) lines.push("    " + v.name + ": {", ...v.fields, "    },");
      return [...lines, "}>;"].join("\n");
    }
    const mixed = layout === "mixed";
    const lines = [mixed ? `export const ${name} = {` : `export enum ${name} {`];
    for (const [i, variant] of variants.entries()) {
      lines.push(...variant.docs);
      if (variant.fields.length) {
        lines.push(`    ${variant.name}: ${i} as Tag<${i}, {`, ...variant.fields, "    }>,");
      } else {
        const suffix = variant.value === undefined ? "" : " = " + variant.value;
        lines.push(`    ${variant.name}${mixed ? ": " + i : suffix},`);
      }
    }
    if (!mixed) return [...lines, "}"].join("\n");
    imports.add("type Tag");
    imports.add("type Variant");
    lines.push("} as const;", `export type ${name} = Variant<typeof ${name}>;`);
    return lines.join("\n");
  }

  function parameters(receiver = false): string[] {
    iterators.clear();
    paramsByName.clear();
    expect("(");
    const params: string[] = [];
    if (receiver) {
      expect("&");
      take("mut");
      expect("self");
      if (!take(",")) {
        expect(")");
        return params;
      }
    }
    while (!take(")")) {
      take("mut");
      const param = ident();
      expect(":");
      const rustType = peek();
      const ty = type();
      paramsByName.set(param, rustType);
      params.push(param + ": " + ty);
      if (!take(",")) {
        expect(")");
        break;
      }
    }
    return params;
  }

  // A field-shorthand constructor can keep Rust's Type.new(...) call sites.
  function constructorItem(name: string): string {
    for (const token of [name, "{", "fn", "new"]) expect(token);
    const params = parameters();
    for (const token of ["->", name, "{", name, "{"]) expect(token);
    const fields: string[] = [];
    while (!take("}")) {
      const field = ident();
      if (!paramsByName.has(field)) throw new SyntaxError("建構欄位缺少同名參數");
      fields.push(field);
      if (!take(",")) {
        expect("}");
        break;
      }
    }
    expect("}");
    expect("}");
    return [
      `export const ${name} = {`,
      `    new(${params.join(", ")}): ${name} {`,
      `        return { ${fields.join(", ")} };`,
      "    }",
      "};",
    ].join("\n");
  }

  function sequence(...parts: string[]) {
    for (const part of parts) expect(part);
  }

  function lifetime() {
    sequence("<", "'", "a", ">");
  }

  function debugCfg() {
    sequence("#", "[", "cfg", "(", "debug_assertions", ")", "]");
  }

  function visibility() {
    expect("pub");
    if (take("(")) sequence("crate", ")");
  }

  function comments(indent: string): string[] {
    const lines = [];
    while (peek()?.startsWith("//")) lines.push(indent + tokens[pos++]);
    return lines;
  }

  // Rust permits a field and method with the same name. Keep prev() callable.
  function fieldName(name: string) {
    return name === "prev" ? "_prev" : name;
  }

  function cursorFactory(fields: Set<string>): string[] {
    const params = parameters();
    sequence("->", "Cursor");
    lifetime();
    sequence("{", "Cursor", "{");
    const values = [];
    const remaining = new Set(fields);
    while (!take("}")) {
      if (peek() === "#") debugCfg();
      const field = ident();
      if (!remaining.delete(field)) throw new SyntaxError("未知或重複的 Cursor 欄位");
      if (take(":")) {
        let value = atom();
        if (value === "input.len()" || value === "input.chars()") value = "str(input)" + value.slice(5);
        values.push(fieldName(field) + ": " + value);
      } else {
        if (!paramsByName.has(field)) throw new SyntaxError("建構欄位缺少同名參數");
        values.push(field);
      }
      expect(",");
    }
    if (remaining.size) throw new SyntaxError("Cursor 初始化缺少欄位");
    expect("}");
    return [
      `    static new(${params.join(", ")}): Cursor {`,
      `        return Object.assign(new Cursor(), { ${values.join(", ")} });`,
      "    }",
    ];
  }

  function cursorExpr(): string {
    if (take("match")) return optionMatch();
    const value = atom();
    if (value === "self.chars.as_str().len()") return "self.chars.len()";
    if (value === "self.chars.as_str().is_empty()") return "str(self.chars.as_str()).is_empty()";
    if (value === "self.prev") return "self._prev";
    return value.replace(/\.next\(\)\.unwrap_or\((\w+)\)$/, ".next_or($1)");
  }

  function optionMatch(): string {
    const value = atom();
    imports.add("match");
    sequence("{", "Some", "(");
    const binding = ident();
    sequence(")", "=>");
    const some = atom();
    sequence(",", "None", "=>");
    const none = atom();
    take(",");
    expect("}");
    return `match(${value}, {\n            Some: (${binding}) => ${some},\n            None: () => ${none},\n        })`;
  }

  // rustc_lexer imports both TokenKind::* and LiteralKind::*.
  function taggedLiteral(): string {
    const variant = path();
    const tag = variant.includes(".") ? variant
      : (variant === "Literal" ? "TokenKind." : "LiteralKind.") + variant;
    expect("{");
    const fields = ["tag: " + tag];
    while (!take("}")) {
      const field = ident();
      fields.push(take(":") ? field + ": " + atom() : field);
      if (!take(",")) {
        expect("}");
        break;
      }
    }
    return "{ " + fields.join(", ") + " }";
  }

  function tokenValue(): string {
    if (!/^[A-Z]/.test(peek())) return atom();
    if (tokens[pos + 1] === "{" || (tokens[pos + 1] === "::" && tokens[pos + 3] === "{")) {
      return taggedLiteral();
    }
    const name = path();
    return name.includes(".") ? name : "TokenKind." + name;
  }

  function guard(): string {
    const negated = take("!");
    let test: string;
    if (take("matches")) {
      sequence("!", "(");
      const value = atom();
      expect(",");
      if (isChar(peek())) {
        const choices = [character()];
        while (take("|")) choices.push(character());
        test = "[" + choices.join(", ") + "].includes(" + value + ")";
        if (negated) test = "!" + test;
      } else {
        test = value + (negated ? " !== " : " === ") + tokenValue();
      }
      expect(")");
    } else {
      test = (negated ? "!" : "") + atom();
      if (take("!=")) test += " !== " + atom();
      else if (take("==")) test += " === " + atom();
    }
    return take("&&") ? test + " && " + guard() : test;
  }

  const isChar = (s: string) => s?.length > 2 && s.startsWith("'") && s.endsWith("'");
  function character(): string {
    if (!isChar(peek())) throw new SyntaxError("預期字元常值");
    return tokens[pos++];
  }

  // Only group adjacent, unguarded char => Unit arms. Preserve guard priority.
  function unitCases(subject: string, indent: string): string[] {
    const cases = [];
    while (isChar(peek()) && tokens[pos + 1] === "=>" &&
           /^[A-Z]\w*$/.test(tokens[pos + 2]) && tokens[pos + 3] === ",") {
      const key = character();
      expect("=>");
      cases.push(indent + "    case " + key + ": return K." + ident() + ";");
      expect(",");
    }
    return cases.length ? [indent + "switch (" + subject + ") {", ...cases, indent + "}"] : [];
  }

  function letSomeElse(indent: string): string[] {
    sequence("Some", "(");
    const name = ident();
    sequence(")", "=");
    const value = atom();
    sequence("else", "{");
    let exit: string;
    if (take("break")) exit = "break";
    else {
      expect("return");
      exit = "return " + atom();
    }
    sequence(";", "}", ";");
    return [indent + "const " + name + " = " + value + ";", indent + "if (" + name + " === null) " + exit + ";"];
  }

  // Statements in token-producing blocks. A Rust tail expression returns from
  // the current method or from the immediately invoked match expression.
  function tokenBlock(indent: string): string[] {
    const lines: string[] = [];
    const inner = indent + "    ";
    while (peek() !== "}") {
      lines.push(...comments(indent));
      if (take("let")) {
        if (peek() === "Some") {
          lines.push(...letSomeElse(indent));
          continue;
        }
        const mutable = take("mut");
        const name = ident();
        expect("=");
        const init = indent + (mutable ? "let " : "const ") + name + " = ";
        if (take("match")) {
          const subject = ident();
          lines.push(init + "((): TokenKind => {", ...charArms(subject, inner), indent + "})();");
        } else {
          const value = tokens[pos + 1] === "{" ? taggedLiteral() + " as const" : atom();
          lines.push(init + value + ";");
        }
        expect(";");
      } else if (peek() === "if" || peek() === "while") {
        const keyword = tokens[pos++];
        lines.push(indent + keyword + " (" + guard() + ") {");
        expect("{");
        lines.push(...tokenBlock(inner));
        expect("}");
        if (take("else")) {
          expect("{");
          lines.push(indent + "} else {", ...tokenBlock(inner));
          expect("}");
        }
        lines.push(indent + "}");
      } else {
        const value = tokenValue();
        if (take("=")) {
          lines.push(indent + value + " = " + atom() + ";");
          expect(";");
        } else if (take(";")) lines.push(indent + value + ";");
        else {
          lines.push(indent + "return " + value + ";");
          break;
        }
      }
    }
    return lines;
  }

  function nestedMatch(indent: string): string[] {
    const lines = [];
    if (!take("(")) {
      lines.push(indent + "switch (" + atom() + ") {");
      expect("{");
      while (!take("}")) {
        const label = take("_") ? "default" : "case " + character();
        expect("=>");
        lines.push(indent + "    " + label + ": return " + tokenValue() + ";");
        expect(",");
      }
      return [...lines, indent + "}"];
    }
    const first = atom();
    expect(",");
    const second = atom();
    sequence(")", "{");
    // Match a pair of lookahead characters, evaluating each operand once.
    const start = pos;
    expect("(");
    character();
    expect(",");
    const binding = ident();
    pos = start;
    lines.push(indent + "const first = " + first + ", " + binding + " = " + second + ";");
    while (!take("_")) {
      const tests = [];
      do {
        expect("(");
        tests.push("first === " + character());
        expect(",");
        if (!take("_")) expect(binding);
        expect(")");
      } while (take("|"));
      let test = tests.join(" || ");
      if (take("if")) test = (tests.length > 1 ? "(" + test + ")" : test) + " && " + guard();
      sequence("=>", "{");
      lines.push(indent + "if (" + test + ") {", ...tokenBlock(indent + "    "), indent + "}");
      expect("}");
    }
    expect("=>");
    lines.push(indent + "return " + tokenValue() + ";");
    sequence(",", "}");
    return lines;
  }

  function charArms(subject: string, indent: string): string[] {
    expect("{");
    const lines = [...comments(indent)];
    const binding = peek();
    if (!/^[a-z_]\w*$/.test(binding) || tokens[pos + 1] !== "if") {
      throw new SyntaxError("字元 match 需要第一個守衛的綁定");
    }
    if (binding !== subject) lines.push(indent + "const " + binding + " = " + subject + ";");
    let aliased = false;
    while (true) {
      lines.push(...comments(indent));
      const cases = unitCases(binding, indent);
      if (cases.length) {
        if (!aliased) lines.push(indent + "const K = TokenKind;");
        aliased = true;
        lines.push(...cases);
        continue;
      }
      if (take("_")) {
        expect("=>");
        lines.push(indent + "return " + tokenValue() + ";");
        sequence(",", "}");
        return lines;
      }
      let test = "";
      if (isChar(peek())) test = binding + " === " + character();
      else {
        expect(binding);
        if (take("@")) {
          const low = character();
          sequence("..", "=");
          test = binding + " >= " + low + " && " + binding + " <= " + character();
        }
      }
      if (take("if")) test += (test ? " && " : "") + guard();
      if (!test) throw new SyntaxError("缺少 match 分支條件");
      expect("=>");
      const prefix = indent + "if (" + test + ") ";
      if (take("{")) {
        lines.push(prefix + "{", ...tokenBlock(indent + "    "), indent + "}");
        expect("}");
      } else if (take("match")) {
        lines.push(prefix + "{", ...nestedMatch(indent + "    "), indent + "}");
        expect(",");
      } else {
        lines.push(prefix + "return " + tokenValue() + ";");
        expect(",");
      }
    }
  }

  function cursorBody(): string[] {
    const lines = ["const self = this;", ...comments("")];
    if (peek() === "let" && tokens[pos + 1] === "Some") return [...lines, ...tokenBlock("")];
    if (peek() === "#") {
      debugCfg();
      expect("{");
      lines.push("return " + cursorExpr() + ";");
      sequence("}", "#", "[", "cfg", "(", "not", "(", "debug_assertions", ")", ")", "]", "{", "EOF_CHAR", "}");
      return lines;
    }
    while (take("let")) {
      const mutable = take("mut");
      const name = ident();
      expect("=");
      const value = cursorExpr();
      const optional = take("?");
      expect(";");
      lines.push(`${mutable ? "let" : "const"} ${name} = ${value};`);
      if (optional) {
        // next()? followed by a debug-only update and Some(c).
        debugCfg();
        sequence("{", "self", ".", "prev", "=", name, ";", "}", "Some", "(", name, ")");
        lines.push(`if (${name} !== null) self._prev = ${name};`, "return " + name + ";");
        return lines;
      }
    }
    while (peek() !== "}") {
      if (take("while")) {
        lines.push(`while (${condition()}) {`);
        expect("{");
        while (!take("}")) {
          lines.push("    " + atom() + ";");
          expect(";");
        }
        lines.push("}");
        continue;
      }
      if (take("(")) {
        const left = cursorExpr();
        expect("-");
        const right = cursorExpr();
        sequence(")", "as", "u32");
        lines.push(`return ${left} - ${right};`);
        break;
      }
      const expr = cursorExpr();
      if (take("=")) {
        lines.push(expr + " = " + cursorExpr() + ";");
        if (peek() !== "}") expect(";");
      } else if (take(";")) lines.push(expr + ";");
      else {
        lines.push("return " + expr + ";");
        break;
      }
    }
    return lines;
  }

  // Translate the debug configuration of rustc_lexer's lifetime-bound Cursor.
  function cursorItem(): string {
    expect("Cursor");
    lifetime();
    expect("{");
    const lines = ["export interface Cursor {"];
    const fields = new Set<string>();
    while (peek() !== "}") {
      lines.push(...comments("    "));
      if (peek() === "pub") visibility();
      if (peek() === "#") debugCfg();
      const name = ident();
      fields.add(name);
      expect(":");
      lines.push(`    ${fieldName(name)}: ${type()},`);
      expect(",");
    }
    sequence("}", "const");
    const constant = ident();
    expect(":");
    const ty = type();
    expect("=");
    const literal = atom();
    sequence(";", "impl");
    lifetime();
    expect("Cursor");
    lifetime();
    expect("{");
    lines.push("}", "", `const ${constant}: ${ty} = ${literal};`, "", "export class Cursor {", "    private constructor() {}");
    visibility();
    sequence("fn", "new");
    lines.push(...cursorFactory(fields));
    while (!take("}")) {
      lines.push("", ...comments("    "));
      visibility();
      expect("fn");
      const method = ident();
      const params = parameters(true);
      const result = take("->") ? ": " + type() : "";
      expect("{");
      lines.push(`    public ${method}(${params.join(", ")})${result} {`, ...cursorBody().map(line => "        " + line), "    }");
      expect("}");
    }
    return [...lines, "}"].join("\n");
  }

  function functionItem(): string {
    const name = ident();
    const params = parameters();
    expect("->");
    const result = type();
    return `export function ${name}(\n    ${params.join(",\n    ")},\n): ${result} ${block("")}`;
  }

  if (take("use")) {
    // Minimal rustc_span compatibility for comparing an interned name to sym::main.
    for (const t of ["rustc_span", "::", "{", "Symbol", ",", "sym", "}", ";"]) expect(t);
    prelude.add("type Symbol = string;");
    prelude.add('const sym = { main: "main" } as const;');
  }
  while (pos < tokens.length) {
    const docs: string[] = [];
    while (peek()?.startsWith("//")) docs.push(tokens[pos++]);
    while (take("#")) {
      expect("[");
      expect("derive");
      expect("(");
      const traits: string[] = [];
      do {
        const trait = ident();
        if (!["Debug", "Copy", "Clone", "Eq", "PartialEq", "PartialOrd", "Ord"].includes(trait)) {
          throw new SyntaxError("不支援的 derive");
        }
        traits.push(trait);
      } while (take(","));
      expect(")");
      expect("]");
      docs.push(`// #[derive(${traits.join(", ")})]`);
    }
    expect("pub");
    let item: string;
    if (take("enum")) item = enumItem();
    else if (take("struct")) {
      const name = peek();
      item = name === "Cursor" && tokens[pos + 1] === "<" ? cursorItem() : structItem();
      if (take("impl")) item += "\n\n" + constructorItem(name);
    }
    else if (take("fn")) item = functionItem();
    else throw new SyntaxError("目前僅支援 pub enum、pub struct 或 pub fn");
    items.push([...docs, item].join("\n"));
  }
  if (!items.length) throw new SyntaxError("缺少可翻譯的項目");
  if (imports.size) {
    if ((imports.has("type Tag") || imports.has("type Tagged") || imports.has("type Chars")) && prelude.delete("type Option<T> = T | null;")) imports.add("type Option");
    if (prelude.delete("type bool = boolean;")) imports.add("type bool");
    if (prelude.delete("type char = string;")) imports.add("type char");
    const names = [...imports];
    const spec = names.every(name => name.startsWith("type "))
      ? "import type { " + names.map(name => name.slice(5)).join(", ")
      : "import { " + names.join(", ");
    prelude.add(spec + " } from " + JSON.stringify(compatPath) + ";");
  }
  if (prelude.size) items.unshift([...prelude].join("\n"));
  return items.join("\n\n") + "\n";
}

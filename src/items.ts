// A small subset of Rust items: unit enums and functions with tail if expressions.
export function translateItems(source: string): string {
  const tokens = source.match(/\/\/[^\n]*|::|->|&&|==|[a-zA-Z_]\w*|\S/g) ?? [];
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
  const items: string[] = [];
  function type(): string {
    const name = ident();
    if (name === "bool") prelude.add("type bool = boolean;");
    if (name === "Option") {
      prelude.add("type Option<T> = T | null;");
      expect("<");
      const inner = type();
      expect(">");
      return `Option<${inner}>`;
    }
    return name;
  }

  function path(): string {
    let name = ident();
    while (take("::")) name += "." + ident();
    return name;
  }

  function condition(): string {
    let result: string;
    if (take("let")) {
      expect("Some");
      expect("(");
      const binding = ident();
      expect(")");
      expect("=");
      // Only same-name bindings can reuse the original variable with TS narrowing.
      expect(binding);
      result = binding + " !== null";
    } else {
      result = path();
      if (take("==")) result += " === " + path();
    }
    return take("&&") ? result + " && " + condition() : result;
  }

  function tail(indent: string): string {
    if (!take("if")) return "return " + path() + ";";
    const test = condition();
    const yes = block(indent);
    expect("else");
    const no = peek() === "if" ? tail(indent) : block(indent);
    return `if (${test}) ${yes} else ${no}`;
  }

  function block(indent: string): string {
    expect("{");
    const inner = indent + "    ";
    const lines = ["{"];
    while (peek()?.startsWith("//")) lines.push(inner + tokens[pos++]);
    lines.push(inner + tail(inner), indent + "}");
    expect("}");
    return lines.join("\n");
  }

  function enumItem(): string {
    const lines = [`export enum ${ident()} {`];
    expect("{");
    while (!take("}")) {
      if (peek()?.startsWith("//")) {
        lines.push("    " + tokens[pos++]);
        continue;
      }
      const variant = ident();
      lines.push(`    ${variant} = "${variant}",`);
      if (!take(",")) {
        expect("}");
        break;
      }
    }
    return [...lines, "}"].join("\n");
  }

  function functionItem(): string {
    const name = ident();
    expect("(");
    const params: string[] = [];
    while (!take(")")) {
      const param = ident();
      expect(":");
      params.push(param + ": " + type());
      if (!take(",")) {
        expect(")");
        break;
      }
    }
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
    if (take("#")) {
      expect("[");
      expect("derive");
      expect("(");
      do {
        if (!["Debug", "Copy", "Clone", "Eq", "PartialEq"].includes(ident())) {
          throw new SyntaxError("不支援的 derive");
        }
      } while (take(","));
      expect(")");
      expect("]");
    }
    expect("pub");
    let item: string;
    if (take("enum")) item = enumItem();
    else if (take("fn")) item = functionItem();
    else throw new SyntaxError("目前僅支援 pub enum 或 pub fn");
    items.push([...docs, item].join("\n"));
  }
  if (!items.length) throw new SyntaxError("缺少可翻譯的項目");
  if (prelude.size) items.unshift([...prelude].join("\n"));
  return items.join("\n\n") + "\n";
}

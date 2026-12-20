// Embedded only when a program reads its own arguments. Bun supplies the
// launcher at index 0 and the script at 1 in JIT and native AOT alike.
declare const Bun: { readonly argv: readonly string[] };
const $std = (() => {
    const argv = Array.from(Bun.argv, String);
    class Option<T> {
        constructor(readonly value?: T) {}
        unwrap_or(fallback: T): T { return this.value ?? fallback; }
    }
    class Parsed {
        constructor(readonly value?: number) {}
        ok() { return new Option(this.value); }
    }
    class Argument {
        constructor(readonly text: string) {}
        parse(type: "i32" | "u32") {
            const s = this.text;
            if (!/^[+-]?[0-9]+$/.test(s)) return new Parsed();
            const n = Number(s);
            if (type === "u32" ? s.startsWith("-") || n > 4294967295 : n < -2147483648 || n > 2147483647)
                return new Parsed();
            return new Parsed(n || 0);
        }
    }
    class Entry {
        constructor(readonly text?: string) {}
        as_deref() { return new Option(this.text); }
        and_then(f: (s: Argument) => Option<number>) {
            return this.text === undefined ? new Option<number>() : f(new Argument(this.text));
        }
    }
    return { env: { args() {
        return { nth(index: number) { return new Entry(argv[index + 1]); } };
    } } };
})();

function main() {
    let a = $std.env.args().nth(1).and_then(s => s.parse("i32").ok()).unwrap_or(10);
    let b = $std.env.args().nth(2).and_then(s => s.parse("i32").ok()).unwrap_or(20);
    console.log("%s", a + b);
}

main();

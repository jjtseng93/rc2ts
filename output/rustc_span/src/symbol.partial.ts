import { Edition, at_least_rust_2018, at_least_rust_2024 } from "./edition";
import { DUMMY_SP, Span, bool } from "../../../src/token-compat";

export const kw = {
    DollarCrate: "$crate",
    PathRoot: "{{root}}",
    Underscore: "_",
    As: "as",
    Break: "break",
    Const: "const",
    Continue: "continue",
    Crate: "crate",
    Else: "else",
    Enum: "enum",
    Extern: "extern",
    False: "false",
    Fn: "fn",
    For: "for",
    If: "if",
    Impl: "impl",
    In: "in",
    Let: "let",
    Loop: "loop",
    Match: "match",
    Mod: "mod",
    Move: "move",
    Mut: "mut",
    Pub: "pub",
    Ref: "ref",
    Return: "return",
    SelfLower: "self",
    SelfUpper: "Self",
    Static: "static",
    Struct: "struct",
    Super: "super",
    Trait: "trait",
    True: "true",
    Type: "type",
    Unsafe: "unsafe",
    Use: "use",
    Where: "where",
    While: "while",
    Abstract: "abstract",
    Become: "become",
    Box: "box",
    Do: "do",
    Final: "final",
    Macro: "macro",
    Override: "override",
    Priv: "priv",
    Typeof: "typeof",
    Unsized: "unsized",
    Virtual: "virtual",
    Yield: "yield",
    Async: "async",
    Await: "await",
    Dyn: "dyn",
    Gen: "gen",
    Try: "try",
    StaticLifetime: "'static",
    UnderscoreLifetime: "'_",
    Auto: "auto",
    Catch: "catch",
    ContractEnsures: "contract_ensures",
    ContractRequires: "contract_requires",
    Default: "default",
    Deref: "deref",
    FieldOf: "field_of",
    Gca: "gca",
    MacroRules: "macro_rules",
    OffsetOf: "offset_of",
    PatternType: "pattern_type",
    Pin: "pin",
    Raw: "raw",
    RawHandle: "raw_handle",
    RescopeExtend: "rescope_extend",
    RescopeScope: "rescope_scope",
    Reuse: "reuse",
    Safe: "safe",
    TypeAscribe: "type_ascribe",
    Union: "union",
    UnwrapBinder: "unwrap_binder",
    ViewType: "view_type",
    WrapBinder: "wrap_binder",
    Yeet: "yeet",
} as const;

export const sym = {
    bool: "bool",
    cfg: "cfg",
    cfg_select: "cfg_select",
    char: "char",
    edition_panic: "edition_panic",
    empty: "",
    f16: "f16",
    f32: "f32",
    f64: "f64",
    f128: "f128",
    i8: "i8",
    i16: "i16",
    i32: "i32",
    i64: "i64",
    i128: "i128",
    isize: "isize",
    panic: "panic",
    panic_2015: "panic_2015",
    panic_2021: "panic_2021",
    rust: "rust",
    rust_2015: "rust_2015",
    rust_2018: "rust_2018",
    rust_2021: "rust_2021",
    rust_2024: "rust_2024",
    str: "str",
    u8: "u8",
    u16: "u16",
    u32: "u32",
    u64: "u64",
    u128: "u128",
    unreachable: "unreachable",
    unreachable_2015: "unreachable_2015",
    unreachable_2021: "unreachable_2021",
    usize: "usize",
} as const;

const ranks = new Map<string, number>();
for (const name of Object.values(kw)) ranks.set(name, ranks.size);
function rank(text: string) { return ranks.get(text) ?? ranks.size; }

export class Symbol {
    readonly index: number;
    constructor(readonly text: string) { this.index = rank(text); }
    is_special(): bool {
        return this.index <= rank(kw.Underscore);
    }
    is_used_keyword_always(): bool {
        return this.index >= rank(kw.As) && this.index <= rank(kw.While);
    }
    is_unused_keyword_always(): bool {
        return this.index >= rank(kw.Abstract) && this.index <= rank(kw.Yield);
    }
    is_used_keyword_conditional(edition: Edition): bool {
        return (this.index >= rank(kw.Async) && this.index <= rank(kw.Dyn)) && edition >= Edition.Edition2018;
    }
    is_unused_keyword_conditional(edition: Edition): bool {
        return this.text === kw.Gen && at_least_rust_2024(edition) || this.text === kw.Try && at_least_rust_2018(edition);
    }
    public is_reserved(edition: Edition): bool {
        return this.is_special() || this.is_used_keyword_always() || this.is_unused_keyword_always() || this.is_used_keyword_conditional(edition) || this.is_unused_keyword_conditional(edition);
    }
    public is_weak(): bool {
        return this.index >= rank(kw.Auto) && this.index <= rank(kw.Yeet);
    }
    public is_path_segment_keyword(): bool {
        return this.text === kw.Super || this.text === kw.SelfLower || this.text === kw.SelfUpper || this.text === kw.Crate || this.text === kw.PathRoot || this.text === kw.DollarCrate;
    }
    public is_bool_lit(): bool {
        return this.text === kw.True || this.text === kw.False;
    }
    public can_be_raw(): bool {
        return this.text !== sym.empty && this.text !== kw.Underscore && !this.is_path_segment_keyword();
    }
}

export class Ident {
    constructor(readonly name: string, readonly span: Span) {}
    private get sym() { return new Symbol(this.name); }
    public static new(name: string, span: Span): Ident {
        if (name === sym.empty) throw Error("called `Ident::new` with empty symbol");
        return new Ident(name, span);
    }
    public static with_dummy_span(name: string): Ident {
        return Ident.new(name, DUMMY_SP);
    }
    public with_span_pos(span: Span): Ident {
        return Ident.new(this.name, Span.with_ctxt(span, Span.ctxt(this.span)));
    }
    public is_special(): bool {
        return this.sym.is_special();
    }
    public is_used_keyword(): bool {
        return this.sym.is_used_keyword_always() || this.sym.is_used_keyword_conditional(Span.edition(this.span));
    }
    public is_unused_keyword(): bool {
        return this.sym.is_unused_keyword_always() || this.sym.is_unused_keyword_conditional(Span.edition(this.span));
    }
    public is_reserved(): bool {
        return this.sym.is_reserved(Span.edition(this.span));
    }
    public is_path_segment_keyword(): bool {
        return this.sym.is_path_segment_keyword();
    }
    public is_raw_guess(): bool {
        return this.sym.can_be_raw() && this.is_reserved();
    }
    static is_special(id: Ident) { return id.is_special(); }
    static is_used_keyword(id: Ident) { return id.is_used_keyword(); }
    static is_unused_keyword(id: Ident) { return id.is_unused_keyword(); }
    static is_path_segment_keyword(id: Ident) { return id.is_path_segment_keyword(); }
}

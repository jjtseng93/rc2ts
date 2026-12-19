// Partial translation by rc2ts. Unsupported methods throw.
export class $TokenKind_Literal<T extends number,A,B> { constructor(readonly tag:T,readonly kind:A,readonly suffix_start:B){} }
function $make_terminated<T extends number>(tag: T) { return <V>(terminated: V) => ({ tag, terminated }); }
function $make_n_hashes<T extends number>(tag: T) { return <V>(n_hashes: V) => ({ tag, n_hashes }); }
import { type u32, type Tag, type Variant, type u8, type Tagged, str, type FromFn, std, type usize, memchr, match, debug_assert, is_ascii_digit, UnicodeEmoji, type Chars, unicode_ident, unicode_properties, type Option, type bool, type char } from "../../../src/compat";

/// Parsed token.
/// It doesn't contain information about data that has been parsed,
/// only the type of the token and its size.
// #[derive(Debug)]
export interface Token {
    kind: TokenKind,
    len: u32,
}

export abstract class Token {
    static new(kind: TokenKind, len: u32): Token {
        return { kind, len };
    }
}

/// Enum representing common lexeme types.
// #[derive(Clone, Copy, Debug, PartialEq, Eq)]
export const TokenKind = {
    /// A line comment, e.g. `// comment`.
    LineComment: 0 as Tag<0, {
        doc_style: Option<DocStyle>,
    }>,
    /// A block comment, e.g. `/* block comment */`.
    ///
    /// Block comments can be recursive, so a sequence like `/* /* */`
    /// will not be considered terminated and will result in a parsing error.
    BlockComment: 1 as Tag<1, {
        doc_style: Option<DocStyle>,
        terminated: bool,
    }>,
    /// Any whitespace character sequence.
    Whitespace: 2,
    Frontmatter: 3 as Tag<3, {
        has_invalid_preceding_whitespace: bool,
        invalid_infostring: bool,
    }>,
    /// An identifier or keyword, e.g. `ident` or `continue`.
    Ident: 4,
    /// An identifier that is invalid because it contains emoji.
    InvalidIdent: 5,
    /// A raw identifier, e.g. "r#ident".
    RawIdent: 6,
    /// A forced keyword like `k#fn`.
    ForcedKeywordIdent: 7,
    /// An unknown literal prefix, like `foo#`, `foo'`, `foo"`. Excludes
    /// literal prefixes that contain emoji, which are considered "invalid".
    ///
    /// Note that only the
    /// prefix (`foo`) is included in the token, not the separator (which is
    /// lexed as its own distinct token). In Rust 2021 and later, reserved
    /// prefixes are reported as errors; in earlier editions, they result in a
    /// (allowed by default) lint, and are treated as regular identifier
    /// tokens.
    UnknownPrefix: 8,
    /// An unknown prefix in a lifetime, like `'foo#`.
    ///
    /// Like `UnknownPrefix`, only the `'` and prefix are included in the token
    /// and not the separator.
    UnknownPrefixLifetime: 9,
    /// A raw lifetime, e.g. `'r#foo`. In edition < 2021 it will be split into
    /// several tokens: `'r` and `#` and `foo`.
    RawLifetime: 10,
    /// Guarded string literal prefix: `#"` or `##`.
    ///
    /// Used for reserving "guarded strings" (RFC 3598) in edition 2024.
    /// Split into the component tokens on older editions.
    GuardedStrPrefix: 11,
    /// Literals, e.g. `12u8`, `1.0e-40`, `b"123"`. Note that `_` is an invalid
    /// suffix, but may be present here on string and float literals. Users of
    /// this type will need to check for and reject that case.
    ///
    /// See [LiteralKind] for more details.
    Literal: 12 as Tag<12, {
        kind: LiteralKindValue,
        suffix_start: u32,
    }>,
    /// A lifetime, e.g. `'a`.
    Lifetime: 13 as Tag<13, {
        // FIXME: this should be renamed to `invalid` as it also signals when
        // there are emoji in the lifetime name, but avoid changing the name so
        // we don't introduce incompatibilities with rust-analyzer.
        starts_with_number: bool,
    }>,
    /// `;`
    Semi: 14,
    /// `,`
    Comma: 15,
    /// `.`
    Dot: 16,
    /// `(`
    OpenParen: 17,
    /// `)`
    CloseParen: 18,
    /// `{`
    OpenBrace: 19,
    /// `}`
    CloseBrace: 20,
    /// `[`
    OpenBracket: 21,
    /// `]`
    CloseBracket: 22,
    /// `@`
    At: 23,
    /// `#`
    Pound: 24,
    /// `~`
    Tilde: 25,
    /// `?`
    Question: 26,
    /// `:`
    Colon: 27,
    /// `$`
    Dollar: 28,
    /// `=`
    Eq: 29,
    /// `!`
    Bang: 30,
    /// `<`
    Lt: 31,
    /// `>`
    Gt: 32,
    /// `-`
    Minus: 33,
    /// `&`
    And: 34,
    /// `|`
    Or: 35,
    /// `+`
    Plus: 36,
    /// `*`
    Star: 37,
    /// `/`
    Slash: 38,
    /// `^`
    Caret: 39,
    /// `%`
    Percent: 40,
    /// Unknown token, not expected by the lexer, e.g. "№"
    Unknown: 41,
    /// End of input.
    Eof: 42,
} as const;
export type TokenKind = Variant<typeof TokenKind>;

// #[derive(Clone, Copy, Debug, PartialEq, Eq)]
export enum DocStyle {
    Outer,
    Inner,
}

/// Enum representing the literal types supported by the lexer.
///
/// Note that the suffix is *not* considered when deciding the `LiteralKind` in
/// this type. This means that float literals like `1f32` are classified by this
/// type as `Int`. (Compare against `rustc_ast::token::LitKind` and
/// `rustc_ast::ast::LitKind`).
// #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
export enum LiteralKind {
    /// `12_u8`, `0o100`, `0b120i99`, `1f32`.
    Int,
    /// `12.34f32`, `1e3`, but not `1f32`.
    Float,
    /// `'a'`, `'\\'`, `'''`, `';`
    Char,
    /// `b'a'`, `b'\\'`, `b'''`, `b';`
    Byte,
    /// `"abc"`, `"abc`
    Str,
    /// `b"abc"`, `b"abc`
    ByteStr,
    /// `c"abc"`, `c"abc`
    CStr,
    /// `r"abc"`, `r#"abc"#`, `r####"ab"###"c"####`, `r#"a`. `None` indicates
    /// an invalid literal.
    RawStr,
    /// `br"abc"`, `br#"abc"#`, `br####"ab"###"c"####`, `br#"a`. `None`
    /// indicates an invalid literal.
    RawByteStr,
    /// `cr"abc"`, "cr#"abc"#", `cr#"a`. `None` indicates an invalid literal.
    RawCStr
}

export type LiteralKindValue = Tagged<typeof LiteralKind, {
    Int: {
        base: Base,
        empty_int: bool
    },
    Float: {
        base: Base,
        empty_exponent: bool
    },
    Char: {
        terminated: bool
    },
    Byte: {
        terminated: bool
    },
    Str: {
        terminated: bool
    },
    ByteStr: {
        terminated: bool
    },
    CStr: {
        terminated: bool
    },
    RawStr: {
        n_hashes: Option<u8>
    },
    RawByteStr: {
        n_hashes: Option<u8>
    },
    RawCStr: {
        n_hashes: Option<u8>
    },
}>;

/// `#"abc"#`, `##"a"` (fewer closing), or even `#"a` (unterminated).
///
/// Can capture fewer closing hashes than starting hashes,
/// for more efficient lexing and better backwards diagnostics.
// #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
export interface GuardedStr {
    n_hashes: u32,
    terminated: bool,
    token_len: u32,
}

// #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
export enum RawStrError {
    /// Non `#` characters exist between `r` and `"`, e.g. `r##~"abcde"##`
    InvalidStarter,
    /// The string was not terminated, e.g. `r###"abcde"##`.
    /// `possible_terminator_offset` is the number of characters after `r` or
    /// `br` where they may have intended to terminate it.
    NoTerminator,
    /// More than 255 `#`s exist.
    TooManyDelimiters
}

export type RawStrErrorValue = Tagged<typeof RawStrError, {
    InvalidStarter: {
        bad_char: char
    },
    NoTerminator: {
        expected: u32,
        found: u32,
        possible_terminator_offset: Option<u32>
    },
    TooManyDelimiters: {
        found: u32
    },
}>;

/// Base of numeric literal encoding according to its prefix.
// #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
export enum Base {
    /// Literal starts with "0b".
    Binary = 2,
    /// Literal starts with "0o".
    Octal = 8,
    /// Literal doesn't contain a prefix.
    Decimal = 10,
    /// Literal starts with "0x".
    Hexadecimal = 16,
}

/// Creates an iterator that produces tokens from the input string.
///
/// When parsing a full Rust document,
/// first [`strip_shebang`] and then allow frontmatters with [`FrontmatterAllowed::Yes`].
///
/// When tokenizing a slice of a document, be sure to disallow frontmatters with [`FrontmatterAllowed::No`]
export function tokenize(
    input: str,
    frontmatter_allowed: FrontmatterAllowed,
): FromFn<Token> {
    let cursor = Cursor.new(input, frontmatter_allowed);
    return std.iter.from_fn(() => {
        const token = cursor.advance_token();
        if (token.kind !== TokenKind.Eof) {
            return token;
        } else {
            return null;
        }
    });
}

/// True if `c` is considered a whitespace according to Rust language definition.
/// See [Rust language reference](https://doc.rust-lang.org/reference/whitespace.html)
/// for definitions of these classes.
export function is_whitespace(
    c: char
): bool {
    // This is Pattern_White_Space.
    //
    // Note that this set is stable (ie, it doesn't change with different
    // Unicode versions), so it's ok to just hard-code the values.
    return ['\u{000A}', '\u{000B}', '\u{000C}', '\u{000D}', '\u{0085}', '\u{2028}', '\u{2029}', '\u{200E}', '\u{200F}', '\u{0009}', '\u{0020}'].includes(c);
}

/// True if `c` is considered horizontal whitespace according to Rust language definition.
export function is_horizontal_whitespace(
    c: char
): bool {
    // This is the horizontal space subset of `Pattern_White_Space` as
    // categorized by UAX #31, Section 4.1.
    //
    // Note that this set is stable (ie, it doesn't change with different
    // Unicode versions), so it's ok to just hard-code the values.
    return ['\u{0009}', '\u{0020}'].includes(c);
}

/// True if `c` is valid as a first character of an identifier.
/// See [Rust language reference](https://doc.rust-lang.org/reference/identifiers.html) for
/// a formal definition of valid identifier name.
export function is_id_start(
    c: char
): bool {
    // This is XID_Start OR '_' (which formally is not a XID_Start).
    return c === '_' || unicode_ident.is_xid_start(c);
}

/// True if `c` is valid as a non-first character of an identifier.
/// See [Rust language reference](https://doc.rust-lang.org/reference/identifiers.html) for
/// a formal definition of valid identifier name.
export function is_id_continue(
    c: char
): bool {
    return unicode_ident.is_xid_continue(c);
}

/// The passed string is lexically an identifier.
export function is_ident(
    string: str
): bool {
    let chars = str(string).chars();
    const start = chars.next();
    if (start !== null) {
        return is_id_start(start) && chars.all(is_id_continue);
    } else {
        return false;
    }
}

export enum FrontmatterAllowed {
    Yes,
    No,
}

/// Peekable iterator over a char sequence.
///
/// Next characters can be peeked via `first` method,
/// and position can be shifted forward via `bump` method.
export interface Cursor {
    len_remaining: usize,
    /// Iterator over chars. Slightly faster than a &str.
    chars: Chars,
    frontmatter_allowed: FrontmatterAllowed,
    _prev: char,
}

const EOF_CHAR: char = '\0';

export class Cursor {
    private constructor() {}
    static new(input: str, frontmatter_allowed: FrontmatterAllowed): Cursor {
        return Object.assign(new Cursor(), { len_remaining: str(input).len(), chars: str(input).chars(), frontmatter_allowed, _prev: EOF_CHAR });
    }

    public as_str(): str {
        const self = this;
        return self.chars.as_str();
    }

    /// Returns the last eaten symbol (or `'\0'` in release builds).
    /// (For debug assertions only.)
    public prev(): char {
        const self = this;
        return self._prev;
    }

    /// Peeks the next symbol from the input stream without consuming it.
    /// If requested position doesn't exist, `EOF_CHAR` is returned.
    /// However, getting `EOF_CHAR` doesn't always mean actual end of file,
    /// it should be checked with `is_eof` method.
    public first(): char {
        const self = this;
        // `.next()` optimizes better than `.nth(0)`
        return self.chars.clone().next_or(EOF_CHAR);
    }

    /// Peeks the second symbol from the input stream without consuming it.
    public second(): char {
        const self = this;
        // `.next()` optimizes better than `.nth(1)`
        let iter = self.chars.clone();
        iter.next();
        return iter.next_or(EOF_CHAR);
    }

    /// Peeks the third symbol from the input stream without consuming it.
    public third(): char {
        const self = this;
        // `.next()` optimizes better than `.nth(2)`
        let iter = self.chars.clone();
        iter.next();
        iter.next();
        return iter.next_or(EOF_CHAR);
    }

    /// Checks if there is nothing more to consume.
    public is_eof(): bool {
        const self = this;
        return str(self.chars.as_str()).is_empty();
    }

    /// Returns amount of already consumed symbols.
    public pos_within_token(): u32 {
        const self = this;
        return self.len_remaining - self.chars.len();
    }

    /// Resets the number of bytes consumed to 0.
    public reset_pos_within_token() {
        const self = this;
        self.len_remaining = self.chars.len();
    }

    /// Moves to the next character.
    public bump(): Option<char> {
        const self = this;
        const c = self.chars.next();
        if (c !== null) self._prev = c;
        return c;
    }

    /// Moves to a substring by a number of bytes.
    public bump_bytes(n: usize) {
        const self = this;
        self.chars = str(self.as_str(), n).chars();
    }

    /// Eats symbols while predicate returns true or until the end of file is reached.
    public eat_while(predicate: (c: char) => bool) {
        const self = this;
        // It was tried making optimized version of this for eg. line comments, but
        // LLVM can inline all of this and compile it down to fast iteration over bytes.
        while (predicate(self.first()) && !self.is_eof()) {
            self.bump();
        }
    }

    public eat_until(byte: u8) {
        const self = this;
        self.chars = match(memchr.memchr(byte, str(self.as_str()).as_bytes_view()), {
            Some: (index) => self.chars.as_str_from(index).chars(),
            None: () => str("").chars(),
        });
    }

    /// Parses a token from the input string.
    public advance_token(): Token {
        const self = this;
        const first_char = self.bump();
        if (first_char === null) return Token.new(TokenKind.Eof, 0);
        const token_kind = ((): TokenKind => {
            const c = first_char;
            if (self.frontmatter_allowed === FrontmatterAllowed.Yes && is_whitespace(c)) {
                let last = first_char;
                while (is_whitespace(self.first())) {
                    const c = self.bump();
                    if (c === null) break;
                    last = c;
                }
                // invalid frontmatter opening as whitespace preceding it isn't newline.
                // combine the whitespace and the frontmatter to a single token as we shall
                // error later.
                if (last !== '\n' && self.as_str().startsWith("---")) {
                    self.bump();
                    return self.frontmatter(true);
                } else {
                    return TokenKind.Whitespace;
                }
            }
            if (c === '-' && self.frontmatter_allowed === FrontmatterAllowed.Yes && self.as_str().startsWith("--")) {
                // happy path
                return self.frontmatter(false);
            }
            // Slash, comment or block comment.
            if (c === '/') {
                switch (self.first()) {
                    case '/': return self.line_comment();
                    case '*': return self.block_comment();
                    default: return TokenKind.Slash;
                }
            }
            // Whitespace sequence.
            if (is_whitespace(c)) return self.whitespace();
            // Raw identifier, raw string literal or identifier.
            if (c === 'r') {
                const first = self.first(), c1 = self.second();
                if (first === '#' && is_id_start(c1)) {
                    self.bump();
                    // `#`
                    self.eat_identifier();
                    return TokenKind.RawIdent;
                }
                if (first === '#' || first === '"') {
                    const res = self.raw_double_quoted_string(1);
                    const suffix_start = self.pos_within_token();
                    if (res.is_ok()) {
                        self.eat_literal_suffix();
                    }
                    const kind = { tag: LiteralKind.RawStr, n_hashes: res.ok() } as const;
                    return new $TokenKind_Literal(TokenKind.Literal, kind, suffix_start);
                }
                return self.ident_or_unknown_prefix(false);
            }
            // Forced keyword identifier or identifier.
            if (c === 'k') {
                const first = self.first(), c1 = self.second();
                if (first === '#' && is_id_start(c1)) {
                    self.bump();
                    // `#`
                    self.eat_identifier();
                    return TokenKind.ForcedKeywordIdent;
                }
                return self.ident_or_unknown_prefix(false);
            }
            // Byte literal, byte string literal, raw byte string literal or identifier.
            if (c === 'b') return self.c_or_byte_string($make_terminated(LiteralKind.ByteStr), $make_n_hashes(LiteralKind.RawByteStr), $make_terminated(LiteralKind.Byte));
            // c-string literal, raw c-string literal or identifier.
            if (c === 'c') return self.c_or_byte_string($make_terminated(LiteralKind.CStr), $make_n_hashes(LiteralKind.RawCStr), null);
            // Identifier (this should be checked after other variant that can
            // start as identifier).
            if (is_id_start(c)) return self.ident_or_unknown_prefix(false);
            // Numeric literal.
            if (c >= '0' && c <= '9') {
                const literal_kind = self.number(c);
                const suffix_start = self.pos_within_token();
                self.eat_literal_suffix();
                return new $TokenKind_Literal(TokenKind.Literal, literal_kind, suffix_start);
            }
            // Guarded string literal prefix: `#"` or `##`
            if (c === '#' && ['"', '#'].includes(self.first())) {
                self.bump();
                return TokenKind.GuardedStrPrefix;
            }
            // One-symbol tokens.
            const K = TokenKind;
            switch (c) {
                case ';': return K.Semi;
                case ',': return K.Comma;
                case '.': return K.Dot;
                case '(': return K.OpenParen;
                case ')': return K.CloseParen;
                case '{': return K.OpenBrace;
                case '}': return K.CloseBrace;
                case '[': return K.OpenBracket;
                case ']': return K.CloseBracket;
                case '@': return K.At;
                case '#': return K.Pound;
                case '~': return K.Tilde;
                case '?': return K.Question;
                case ':': return K.Colon;
                case '$': return K.Dollar;
                case '=': return K.Eq;
                case '!': return K.Bang;
                case '<': return K.Lt;
                case '>': return K.Gt;
                case '-': return K.Minus;
                case '&': return K.And;
                case '|': return K.Or;
                case '+': return K.Plus;
                case '*': return K.Star;
                case '^': return K.Caret;
                case '%': return K.Percent;
            }
            // Lifetime or character literal.
            if (c === '\'') return self.lifetime_or_char();
            // String literal.
            if (c === '"') {
                const terminated = self.double_quoted_string();
                const suffix_start = self.pos_within_token();
                if (terminated) {
                    self.eat_literal_suffix();
                }
                const kind = { tag: LiteralKind.Str, terminated } as const;
                return new $TokenKind_Literal(TokenKind.Literal, kind, suffix_start);
            }
            // Identifier starting with an emoji. Only lexed for graceful error recovery.
            if (is_emoji(c)) return self.invalid_ident();
            return TokenKind.Unknown;
        })();
        if (self.frontmatter_allowed === FrontmatterAllowed.Yes && token_kind !== TokenKind.Whitespace) {
            // stop allowing frontmatters after first non-whitespace token
            self.frontmatter_allowed = FrontmatterAllowed.No;
        }
        const res = Token.new(token_kind, self.pos_within_token());
        self.reset_pos_within_token();
        return res;
    }

    /// Given that one `-` was eaten, eat the rest of the frontmatter.
    private frontmatter(has_invalid_preceding_whitespace: bool): TokenKind { throw Error("untranslated: frontmatter"); }

    private line_comment(): TokenKind {
        const self = this;
        debug_assert(self.prev() === '/' && self.first() === '/');
        self.bump();
        const doc_style = (() => {
            const c = self.first();
            // `//!` is an inner line doc comment.
            if (c === '!') return DocStyle.Inner;
            // `////` (more than 3 slashes) is not considered a doc comment.
            else if (c === '/' && (self.second() !== '/')) return DocStyle.Outer;
            else return null;
        })();
        self.eat_until(10);
        return { tag: TokenKind.LineComment, doc_style };
    }

    private block_comment(): TokenKind {
        const self = this;
        debug_assert(self.prev() === '/' && self.first() === '*');
        self.bump();
        const doc_style = (() => {
            const c = self.first();
            // `/*!` is an inner block doc comment.
            if (c === '!') return DocStyle.Inner;
            // `/***` (more than 2 stars) is not considered a doc comment.
            // `/**/` is not considered a doc comment.
            else if (c === '*' && (!['*', '/'].includes(self.second()))) return DocStyle.Outer;
            else return null;
        })();
        let depth = 1;
        while (true) {
            const c = self.bump();
            if (c === null) break;
            if (c === '/' && (self.first() === '*')) {
                self.bump();
                depth += 1;
            }
            else if (c === '*' && (self.first() === '/')) {
                self.bump();
                depth -= 1;
                if (depth === 0) {
                    // This block comment is closed, so for a construction like "/* */ */"
                    // there will be a successfully parsed block comment "/* */"
                    // and " */" will be processed separately.
                    break;
                }
            }
        }
        return { tag: TokenKind.BlockComment, doc_style, terminated: depth === 0 };
    }

    private whitespace(): TokenKind {
        const self = this;
        debug_assert(is_whitespace(self.prev()));
        self.eat_while(is_whitespace);
        return TokenKind.Whitespace;
    }

    private ident_or_unknown_prefix(already_invalid: bool): TokenKind {
        const self = this;
        debug_assert(is_id_start(self.prev()) || already_invalid);
        // Start is already eaten, eat the rest of identifier.
        self.eat_while(is_id_continue);
        // Known prefixes must have been handled earlier. So if
        // we see a prefix here, it is definitely an unknown prefix.
        const c = self.first();
        if (['#', '"', '\''].includes(c)) return TokenKind.UnknownPrefix;
        else if (is_emoji(c)) return self.invalid_ident();
        else return TokenKind.Ident;
    }

    private invalid_ident(): TokenKind {
        const self = this;
        // Start is already eaten, eat the rest of identifier.
        self.eat_while(c => is_id_continue(c) || is_emoji(c));
        // An invalid identifier followed by '#' or '"' or '\'' could be
        // interpreted as an invalid literal prefix. We don't bother doing that
        // because the treatment of invalid identifiers and invalid prefixes
        // would be the same.
        return TokenKind.InvalidIdent;
    }

    private c_or_byte_string(mk_kind: (x: bool) => LiteralKindValue, mk_kind_raw: (x: Option<u8>) => LiteralKindValue, single_quoted: Option<(x: bool) => LiteralKindValue>): TokenKind {
        const self = this;
        const first = self.first(), second = self.second();
        if (first === '\'' && single_quoted !== null) {
            self.bump();
            const terminated = self.single_quoted_string();
            const suffix_start = self.pos_within_token();
            if (terminated) {
                self.eat_literal_suffix();
            }
            const kind = single_quoted(terminated);
            return new $TokenKind_Literal(TokenKind.Literal, kind, suffix_start);
        }
        if (first === '"') {
            self.bump();
            const terminated = self.double_quoted_string();
            const suffix_start = self.pos_within_token();
            if (terminated) {
                self.eat_literal_suffix();
            }
            const kind = mk_kind(terminated);
            return new $TokenKind_Literal(TokenKind.Literal, kind, suffix_start);
        }
        if (first === 'r' && second === '"' || first === 'r' && second === '#') {
            self.bump();
            const res = self.raw_double_quoted_string(2);
            const suffix_start = self.pos_within_token();
            if (res.is_ok()) {
                self.eat_literal_suffix();
            }
            const kind = mk_kind_raw(res.ok());
            return new $TokenKind_Literal(TokenKind.Literal, kind, suffix_start);
        }
        return self.ident_or_unknown_prefix(false);
    }

    private number(first_digit: char): LiteralKindValue {
        const self = this;
        debug_assert('0' <= self.prev() && self.prev() <= '9');
        let base = Base.Decimal;
        if (first_digit === '0') {
            // Attempt to parse encoding base.
            const c = self.first();
            if (c === 'b') {
                base = Base.Binary;
                self.bump();
                if (!self.eat_decimal_digits()) {
                    return { tag: LiteralKind.Int, base, empty_int: true };
                }
            }
            else if (c === 'o') {
                base = Base.Octal;
                self.bump();
                if (!self.eat_decimal_digits()) {
                    return { tag: LiteralKind.Int, base, empty_int: true };
                }
            }
            else if (c === 'x') {
                base = Base.Hexadecimal;
                self.bump();
                if (!self.eat_hexadecimal_digits()) {
                    return { tag: LiteralKind.Int, base, empty_int: true };
                }
            }
            // Not a base prefix; consume additional digits.
            else if ((c >= '0' && c <= '9' || c === '_')) {
                self.eat_decimal_digits();
            }
            // Also not a base prefix; nothing more to do here.
            else if (['.', 'e', 'E'].includes(c)) {
            }
            // Just a 0.
            else return { tag: LiteralKind.Int, base, empty_int: false };
        } else {
            // No base prefix, parse number in the usual way.
            self.eat_decimal_digits();
        }
        const c = self.first();
        // Don't be greedy if this is actually an
        // integer literal followed by field/method access or a range pattern
        // (`0..2` and `12.foo()`)
        if (c === '.' && (self.second() !== '.' && !is_id_start(self.second()))) {
            // might have stuff after the ., and if it does, it needs to start
            // with a number
            self.bump();
            let empty_exponent = false;
            if (is_ascii_digit(self.first())) {
                self.eat_decimal_digits();
                const c = self.first();
                if (['e', 'E'].includes(c)) {
                    self.bump();
                    empty_exponent = !self.eat_float_exponent();
                }
            }
            return { tag: LiteralKind.Float, base, empty_exponent };
        }
        else if (['e', 'E'].includes(c)) {
            self.bump();
            const empty_exponent = !self.eat_float_exponent();
            return { tag: LiteralKind.Float, base, empty_exponent };
        }
        else return { tag: LiteralKind.Int, base, empty_int: false };
    }

    private lifetime_or_char(): TokenKind {
        const self = this;
        debug_assert(self.prev() === '\'');
        let invalid = false;
        const can_be_a_lifetime = (() => {
            if (self.second() === '\'') {
                // It's surely not a lifetime.
                return false;
            } else {
                // If the first symbol is valid for identifier, it can be a lifetime.
                // Also check if it's a number for a better error reporting (so '0 will
                // be reported as invalid lifetime and not as unterminated char literal).
                const c = self.first();
                invalid = (is_ascii_digit(c)) || invalid;
                invalid = (is_emoji(c)) || invalid;
                return is_id_start(c) || invalid;
            }
        })();
        if (!can_be_a_lifetime) {
            const terminated = self.single_quoted_string();
            const suffix_start = self.pos_within_token();
            if (terminated) {
                self.eat_literal_suffix();
            }
            const kind = { tag: LiteralKind.Char, terminated } as const;
            return new $TokenKind_Literal(TokenKind.Literal, kind, suffix_start);
        }
        if (self.first() === 'r' && self.second() === '#' && is_id_start(self.third())) {
            // Eat "r" and `#`, and identifier start characters.
            self.bump();
            self.bump();
            self.bump();
            self.eat_while(is_id_continue);
            return TokenKind.RawLifetime;
        }
        // Either a lifetime or a character literal with
        // length greater than 1.
        const starts_with_number = is_ascii_digit(self.first());
        // Skip the literal contents.
        // First symbol can be a number (which isn't a valid identifier start),
        // so skip it without any checks.
        self.bump();
        invalid = (self.ident_or_unknown_prefix(invalid) === TokenKind.InvalidIdent) || invalid;
        const c = self.first();
        // Check if after skipping literal contents we've met a closing
        // single quote (which means that user attempted to create a
        // string with single quotes).
        if (c === '\'') {
            self.bump();
            const kind = { tag: LiteralKind.Char, terminated: true } as const;
            return new $TokenKind_Literal(TokenKind.Literal, kind, self.pos_within_token());
        }
        else if (c === '#' && (!starts_with_number)) return TokenKind.UnknownPrefixLifetime;
        else return { tag: TokenKind.Lifetime, starts_with_number: invalid };
    }

    private single_quoted_string(): bool {
        const self = this;
        debug_assert(self.prev() === '\'');
        // Check if it's a one-symbol literal.
        if (self.second() === '\'' && self.first() !== '\\') {
            self.bump();
            self.bump();
            return true;
        }
        // Literal has more than one symbol.
        // Parse until either quotes are terminated or error is detected.
        while (true) {
            const c = self.first();
            // Quotes are terminated, finish parsing.
            if (c === '\'') {
                self.bump();
                return true;
            }
            // Probably beginning of the comment, which we don't want to include
            // to the error report.
            else if (c === '/') break;
            // Newline without following '\'' means unclosed quote, stop parsing.
            else if (c === '\n' && (self.second() !== '\'')) break;
            // End of file, stop parsing.
            else if (c === EOF_CHAR && (self.is_eof())) break;
            // Escaped slash is considered one character, so bump twice.
            else if (c === '\\') {
                self.bump();
                self.bump();
            }
            // Skip the character.
            else {
                self.bump();
            }
        }
        // String was not terminated.
        return false;
    }

    /// Eats double-quoted string and returns true
    /// if string is terminated.
    private double_quoted_string(): bool {
        const self = this;
        debug_assert(self.prev() === '"');
        while (true) {
            const c = self.bump();
            if (c === null) break;
            if (c === '"') {
                return true;
            }
            else if (c === '\\' && (self.first() === '\\' || self.first() === '"')) {
                // Bump again to skip escaped character.
                self.bump();
            }
        }
        // End of file reached.
        return false;
    }

    /// Eats the double-quoted string and returns `n_hashes` and an error if encountered.
    private raw_double_quoted_string(prefix_len: u32): { is_ok(): boolean; ok(): Option<u8>; err(): Option<RawStrErrorValue> } { throw Error("untranslated: raw_double_quoted_string"); }

    private eat_decimal_digits(): bool {
        const self = this;
        let has_digits = false;
        while (true) {
            const c = self.first();
            if (c === '_') {
                self.bump();
            }
            else if ((c >= '0' && c <= '9')) {
                has_digits = true;
                self.bump();
            }
            else break;
        }
        return has_digits;
    }

    private eat_hexadecimal_digits(): bool {
        const self = this;
        let has_digits = false;
        while (true) {
            const c = self.first();
            if (c === '_') {
                self.bump();
            }
            else if ((c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F')) {
                has_digits = true;
                self.bump();
            }
            else break;
        }
        return has_digits;
    }

    /// Eats the float exponent. Returns true if at least one digit was met,
    /// and returns false otherwise.
    private eat_float_exponent(): bool {
        const self = this;
        debug_assert(self.prev() === 'e' || self.prev() === 'E');
        if (self.first() === '-' || self.first() === '+') {
            self.bump();
        }
        return self.eat_decimal_digits();
    }

    // Eats the suffix of the literal, e.g. "u8".
    private eat_literal_suffix() {
        const self = this;
        self.eat_identifier();
    }

    // Eats the identifier. Note: succeeds on `_`, which isn't a valid
    // identifier.
    private eat_identifier() {
        const self = this;
        if (!is_id_start(self.first())) {
            return;
        }
        self.bump();
        self.eat_while(is_id_continue);
    }
}

function is_emoji(
    c: char
): bool {
    return !/^[\x00-\x7f]$/.test(c) && UnicodeEmoji.is_emoji_char(c);
}

export function strip_shebang(input: str): Option<usize> {
    if (input.startsWith("#!")) {
        let input_tail = input.slice("#!".length);
        let tokens = tokenize(input_tail, FrontmatterAllowed.No);
        let tok = tokens.next()?.kind;
        while (tok === TokenKind.Whitespace || (typeof tok === "object" && "doc_style" in tok && tok.doc_style === null)) {
            tok = tokens.next()?.kind;
        }
        if (tok !== TokenKind.OpenBracket) {
            let end = input_tail.indexOf('\n');
            if (end === -1) end = input_tail.length;
            else if (input_tail[end - 1] === '\r') end--;
            return 2 + Buffer.byteLength(input_tail.slice(0, end));
        }
    }
    return null;
}

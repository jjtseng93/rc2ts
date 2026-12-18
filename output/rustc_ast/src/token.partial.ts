// Partial translation by rc2ts. Token data and constructors.
import type { u8, ErrorGuaranteed, Tuple, InvisibleOrigin, Symbol, Ident, AttrStyle, Span } from "../../../src/parse-compat";

export enum CommentKind {
    Line,
    Block,
}

export enum LitKind {
    Bool,
    Byte,
    Char,
    Integer,
    Float,
    Str,
    StrRaw,
    ByteStr,
    ByteStrRaw,
    CStr,
    CStrRaw,
    Err,
}

export type LitKindValue = Tuple<typeof LitKind, {
    StrRaw: [u8],
    ByteStrRaw: [u8],
    CStrRaw: [u8],
    Err: [ErrorGuaranteed],
}>;

export enum IdentKind {
    Normal,
    Raw,
    ForcedKeyword,
}

export enum TokenKind {
    Eq,
    Lt,
    Le,
    EqEq,
    Ne,
    Ge,
    Gt,
    AndAnd,
    OrOr,
    Bang,
    Tilde,
    Plus,
    Minus,
    Star,
    Slash,
    Percent,
    Caret,
    And,
    Or,
    Shl,
    Shr,
    PlusEq,
    MinusEq,
    StarEq,
    SlashEq,
    PercentEq,
    CaretEq,
    AndEq,
    OrEq,
    ShlEq,
    ShrEq,
    At,
    Dot,
    DotDot,
    DotDotDot,
    DotDotEq,
    Comma,
    Semi,
    Colon,
    PathSep,
    RArrow,
    LArrow,
    FatArrow,
    Pound,
    Dollar,
    Question,
    SingleQuote,
    OpenParen,
    CloseParen,
    OpenBrace,
    CloseBrace,
    OpenBracket,
    CloseBracket,
    OpenInvisible,
    CloseInvisible,
    Literal,
    Ident,
    NtIdent,
    Lifetime,
    NtLifetime,
    DocComment,
    Eof,
}

export type TokenKindValue = Tuple<typeof TokenKind, {
    OpenInvisible: [InvisibleOrigin],
    CloseInvisible: [InvisibleOrigin],
    Literal: [Lit],
    Ident: [Symbol, IdentKind],
    NtIdent: [Ident, IdentKind],
    Lifetime: [Symbol, IdentKind],
    NtLifetime: [Ident, IdentKind],
    DocComment: [CommentKind, AttrStyle, Symbol],
}>;

type Option<T> = T | null;

export interface Token {
    kind: TokenKindValue,
    span: Span,
}

export abstract class Token {
    static new(kind: TokenKindValue, span: Span): Token {
        return { kind, span };
    }
}

export interface Lit {
    kind: LitKindValue,
    symbol: Symbol,
    suffix: Option<Symbol>,
}

export abstract class Lit {
    static new(kind: LitKindValue, symbol: Symbol, suffix: Option<Symbol>): Lit {
        return { kind, symbol, suffix };
    }
}

// Partial translation by rc2ts. Token data, constructors and token operations.
import { match, matchBool, flag, Some, None, tag, cases, variants, splitRules, pairRules, _, returnNone, Span, Ident, TokenPair, DUMMY_SP, id, lt, is_some, is_some_and, test, type bool, type u8, type ErrorGuaranteed, type Tuple, type Symbol, type AttrStyle, type MetaVarKind } from "../../../src/token-compat";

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
    OpenInvisible: [InvisibleOriginValue],
    CloseInvisible: [InvisibleOriginValue],
    Literal: [Lit],
    Ident: [Symbol, IdentKind],
    NtIdent: [Ident, IdentKind],
    Lifetime: [Symbol, IdentKind],
    NtLifetime: [Ident, IdentKind],
    DocComment: [CommentKind, AttrStyle, Symbol],
}>;

export enum Delimiter {
    Parenthesis,
    Brace,
    Bracket,
    Invisible,
}

export type DelimiterValue = Tuple<typeof Delimiter, {
    Invisible: [InvisibleOriginValue],
}>;

export enum InvisibleOrigin {
    MetaVar,
    ProcMacro,
}

export type InvisibleOriginValue = Tuple<typeof InvisibleOrigin, {
    MetaVar: [MetaVarKind],
}>;

type Option<T> = T | null;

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

export interface Token {
    kind: TokenKindValue,
    span: Span,
}

export class Token {
    constructor(public kind: TokenKindValue, public span: Span) {}
    static new(kind: TokenKindValue, span: Span): Token {
        return new Token(kind, span);
    }
    public static dummy() { return Token.new(TokenKind.Question, DUMMY_SP) }
    public static from_ast_ident(ident: Ident): Token {
        let kind = ident.is_raw_guess() ? IdentKind.Raw : IdentKind.Normal;
        return Token.new(new TokenPair(TokenKind.Ident, ident.name, kind), ident.span);
    }
    public ident(): Option<{id: Ident, kind: IdentKind}> {
        return id(this.kind,
            K.Ident, (name, kind) => Some({ id: Ident.new(name, this.span), kind }),
            K.NtIdent, (ident, kind) => Some({ id: ident, kind }), None);
    }
    public lifetime(): Option<{id: Ident, kind: IdentKind}> {
        return lt(this.kind,
            K.Lifetime, (name, kind) => Some({ id: Ident.new(name, this.span), kind }),
            K.NtLifetime, (ident, kind) => Some({ id: ident, kind }), None);
    }
    public is_ident(): bool {
        return is_some(this.ident());
    }
    public is_lifetime(): bool {
        return is_some(this.lifetime());
    }
    public is_ident_named(name: Symbol): bool {
        return test(this.ident(), ({ id: ident }) => ident.name === name);
    }
    public non_raw_ident(): Option<Ident> {
        let pair = this.ident();
        return pair && (pair.kind === IdentKind.Normal || pair.kind === IdentKind.ForcedKeyword) ? Some(pair.id) : None;
    }
    public is_keyword(kw: Symbol): bool {
        return is_some_and(this.non_raw_ident(), id => id.name === kw);
    }
    public is_forced_keyword(kw: Symbol): bool {
        return test(this.ident(), ({ id, kind }) => kind === IdentKind.ForcedKeyword && id.name === kw);
    }
    public is_path_segment_keyword(): bool {
        return is_some_and(this.non_raw_ident(), Ident.is_path_segment_keyword);
    }
    public is_special_ident(): bool {
        return is_some_and(this.non_raw_ident(), Ident.is_special);
    }
    public is_used_keyword(): bool {
        return is_some_and(this.non_raw_ident(), Ident.is_used_keyword);
    }
    public is_unused_keyword(): bool {
        return is_some_and(this.non_raw_ident(), Ident.is_unused_keyword);
    }
    public is_reserved_ident(): bool {
        return test(this.ident(), ({ id, kind }) => ident_of_kind_is_reserved(id,kind));
    }
    public is_qpath_start(): bool {
        return this.kind === K.Lt || this.kind === K.Shl;
    }
    public is_path_start(): bool {
        return this.kind === K.PathSep || this.is_qpath_start() || this.is_path_segment_keyword() || this.is_non_reserved_ident();
    }
    public is_non_reserved_ident(): bool {
        return is_some(this.non_reserved_ident());
    }
    public non_reserved_ident(): Option<Ident> {
        let id = this.ident();
        return id && !ident_of_kind_is_reserved(id.id, id.kind) ? Some(id.id) : None;
    }
}

export function ident_of_kind_is_reserved(id: Ident, kind: IdentKind): bool {
    switch (kind) {
        case IdentKind.Normal: return id.is_reserved();
        case IdentKind.Raw: return false;
        case IdentKind.ForcedKeyword: return true;
    }
}

const K = TokenKind;

export function open_delim(self: TokenKindValue): Option<DelimiterValue> {
    return match(self, [
        K.OpenParen, Some(Delimiter.Parenthesis),
        K.OpenBrace, Some(Delimiter.Brace),
        K.OpenBracket, Some(Delimiter.Bracket),
    ], K.OpenInvisible, Delimiter.Invisible, None);
}

export function close_delim(self: TokenKindValue): Option<DelimiterValue> {
    return match(self, [
        K.CloseParen, Some(Delimiter.Parenthesis),
        K.CloseBrace, Some(Delimiter.Brace),
        K.CloseBracket, Some(Delimiter.Bracket),
    ], K.CloseInvisible, Delimiter.Invisible, None);
}

export function is_delim(self: TokenKindValue) {
    return open_delim(self) !== null || close_delim(self) !== null;
}

function skip_origin(self: InvisibleOriginValue) {
    return flag(self, InvisibleOrigin.MetaVar, false, InvisibleOrigin.ProcMacro, true);
}

export function skip(self: DelimiterValue) {
    return matchBool(self, [Delimiter.Parenthesis, Delimiter.Bracket, Delimiter.Brace], false, Delimiter.Invisible, skip_origin);
}

export function as_open_token_kind(self: DelimiterValue) {
    return match(self, [
        Delimiter.Parenthesis, K.OpenParen,
        Delimiter.Brace, K.OpenBrace,
        Delimiter.Bracket, K.OpenBracket,
    ], Delimiter.Invisible, K.OpenInvisible, None)!;
}

export function as_close_token_kind(self: DelimiterValue) {
    return match(self, [
        Delimiter.Parenthesis, K.CloseParen,
        Delimiter.Brace, K.CloseBrace,
        Delimiter.Bracket, K.CloseBracket,
    ], Delimiter.Invisible, K.CloseInvisible, None)!;
}

export const break_two_token_op = splitRules<TokenKindValue>(K, [
    "(Le,1) => (Lt,Eq)",
    "(EqEq,1) => (Eq,Eq)",
    "(Ne,1) => (Bang,Eq)",
    "(Ge,1) => (Gt,Eq)",
    "(AndAnd,1) => (And,And)",
    "(OrOr,1) => (Or,Or)",
    "(Shl,1) => (Lt,Lt)",
    "(Shr,1) => (Gt,Gt)",
    "(PlusEq,1) => (Plus,Eq)",
    "(MinusEq,1) => (Minus,Eq)",
    "(StarEq,1) => (Star,Eq)",
    "(SlashEq,1) => (Slash,Eq)",
    "(PercentEq,1) => (Percent,Eq)",
    "(CaretEq,1) => (Caret,Eq)",
    "(AndEq,1) => (And,Eq)",
    "(OrEq,1) => (Or,Eq)",
    "(ShlEq,1) => (Lt,Le)",
    "(ShlEq,2) => (Shl,Eq)",
    "(ShrEq,1) => (Gt,Ge)",
    "(ShrEq,2) => (Shr,Eq)",
    "(DotDot,1) => (Dot,Dot)",
    "(DotDotDot,1) => (Dot,DotDot)",
    "(DotDotDot,2) => (DotDot,Dot)",
    "(DotDotEq,2) => (DotDot,Eq)",
    "(PathSep,1) => (Colon,Colon)",
    "(RArrow,1) => (Minus,Gt)",
    "(LArrow,1) => (Lt,Minus)",
    "(FatArrow,1) => (Eq,Gt)",
]);

const punct = cases(K, {
    "Eq|Lt|Le|EqEq|Ne|Ge|Gt|AndAnd|OrOr|Bang|Tilde|Plus|Minus|Star|Slash|Percent|Caret|And|Or|Shl|Shr|PlusEq|MinusEq|StarEq|SlashEq|PercentEq|CaretEq|AndEq|OrEq|ShlEq|ShrEq|At|Dot|DotDot|DotDotDot|DotDotEq|Comma|Semi|Colon|PathSep|RArrow|LArrow|FatArrow|Pound|Dollar|Question|SingleQuote": true,
    "OpenParen|CloseParen|OpenBrace|CloseBrace|OpenBracket|CloseBracket|OpenInvisible|CloseInvisible|Literal|DocComment|Ident|NtIdent|Lifetime|NtLifetime|Eof": false,
});

export function is_punct(self: Token) {
    return punct(tag(self.kind));
}

const join = pairRules<TokenKindValue>([
    [K.Eq, K.Eq, K.EqEq],
    [K.Eq, K.Gt, K.FatArrow],
    [K.Eq, _, returnNone],
    [K.Lt, K.Eq, K.Le],
    [K.Lt, K.Lt, K.Shl],
    [K.Lt, K.Le, K.ShlEq],
    [K.Lt, K.Minus, K.LArrow],
    [K.Lt, _, returnNone],
    [K.Gt, K.Eq, K.Ge],
    [K.Gt, K.Gt, K.Shr],
    [K.Gt, K.Ge, K.ShrEq],
    [K.Gt, _, returnNone],
    [K.Bang, K.Eq, K.Ne],
    [K.Bang, _, returnNone],
    [K.Plus, K.Eq, K.PlusEq],
    [K.Plus, _, returnNone],
    [K.Minus, K.Eq, K.MinusEq],
    [K.Minus, K.Gt, K.RArrow],
    [K.Minus, _, returnNone],
    [K.Star, K.Eq, K.StarEq],
    [K.Star, _, returnNone],
    [K.Slash, K.Eq, K.SlashEq],
    [K.Slash, _, returnNone],
    [K.Percent, K.Eq, K.PercentEq],
    [K.Percent, _, returnNone],
    [K.Caret, K.Eq, K.CaretEq],
    [K.Caret, _, returnNone],
    [K.And, K.Eq, K.AndEq],
    [K.And, K.And, K.AndAnd],
    [K.And, _, returnNone],
    [K.Or, K.Eq, K.OrEq],
    [K.Or, K.Or, K.OrOr],
    [K.Or, _, returnNone],
    [K.Shl, K.Eq, K.ShlEq],
    [K.Shl, _, returnNone],
    [K.Shr, K.Eq, K.ShrEq],
    [K.Shr, _, returnNone],
    [K.Dot, K.Dot, K.DotDot],
    [K.Dot, K.DotDot, K.DotDotDot],
    [K.Dot, _, returnNone],
    [K.DotDot, K.Dot, K.DotDotDot],
    [K.DotDot, K.Eq, K.DotDotEq],
    [K.DotDot, _, returnNone],
    [K.Colon, K.Colon, K.PathSep],
    [K.Colon, _, returnNone],
    [K.SingleQuote, K.Ident, {tag: K.Lifetime, prefix: "'"}],
    [K.SingleQuote, _, returnNone],
    [variants(K, "Le|EqEq|Ne|Ge|AndAnd|OrOr|Tilde|PlusEq|MinusEq|StarEq|SlashEq|PercentEq|CaretEq|AndEq|OrEq|ShlEq|ShrEq|At|DotDotDot|DotDotEq|Comma|Semi|PathSep|RArrow|LArrow|FatArrow|Pound|Dollar|Question|OpenParen|CloseParen|OpenBrace|CloseBrace|OpenBracket|CloseBracket|OpenInvisible|CloseInvisible|Literal|Ident|NtIdent|Lifetime|NtLifetime|DocComment|Eof"), _, returnNone],
]);

export function glue(self: Token, joint: Token): Option<Token> {
    const kind = join(self.kind, joint.kind);
    if (kind === None) return None;
    return Some(Token.new(kind, Span.to(self.span, joint.span)));
}

import { Delimiter, NonterminalKind, Token, DelimSpacing, DelimSpan, Ident, Span, Vec, Option, usize, Variant, tok, decl, seq, ref, delim } from "../../../src/mbe";

export interface Delimited {
    delim: Delimiter,
    tts: Vec<TokenTree>,
}

export interface SequenceRepetition {
    tts: Vec<TokenTree>,
    separator: Option<Token>,
    kleene: KleeneToken,
    num_captures: usize,
}

export interface KleeneToken {
    span: Span,
    op: KleeneOp,
}

export const KleeneToken = {
    new(op: KleeneOp, span: Span): KleeneToken {
        return { span, op };
    }
};

export enum KleeneOp {
    ZeroOrMore,
    OneOrMore,
    ZeroOrOne,
}

export const TokenTree = {
    Token: tok<Token>()("Token"),
    Delimited: delim<DelimSpan, DelimSpacing, Delimited>()("Delimited"),
    Sequence: seq<DelimSpan, SequenceRepetition>()("Sequence"),
    MetaVar: ref<Span, Ident>()("MetaVar"),
    MetaVarDecl: decl<{ span: Span, name: Ident, kind: NonterminalKind }>()("MetaVarDecl"),
};
export type TokenTree = Variant<typeof TokenTree>;

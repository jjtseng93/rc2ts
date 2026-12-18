// Partial translation by rc2ts. Token streams and tree cursor.
import { Span, type Option, type usize, debug_assert, assert_ne, type Variant, Vec, pair, quad, LazyLock, Arc } from "../../../src/stream";

import { Token, type TokenKindValue as TokenKind, type DelimiterValue as Delimiter } from "./token.partial";

export const TokenTree = {
    Token: pair<Token, Spacing>(),
    Delimited: quad<DelimSpan, DelimSpacing, Delimiter, TokenStream>(),
    token_alone(kind: TokenKind, span: Span) { return TokenTree.Token(Token.new(kind, span), Spacing.Alone) },
    token_joint(kind: TokenKind, span: Span) { return TokenTree.Token(Token.new(kind, span), Spacing.Joint) },
    token_joint_hidden(kind: TokenKind, span: Span) { return TokenTree.Token(Token.new(kind, span), Spacing.JointHidden) },
}
export type TokenTree = Variant<typeof TokenTree>;

export enum Spacing {
    Alone,
    Joint,
    JointHidden,
}

const EMPTY_TOKEN_STREAM:LazyLock<TokenStream> = LazyLock.new(() => new TokenStream(Arc.new(Vec.new())))

export class TokenStream {
    constructor(readonly _0: Arc<Vec<TokenTree>>) {}
    public static new(tts: Vec<TokenTree>): TokenStream {
        return tts.is_empty() ? TokenStream.default() : new TokenStream(Arc.new(tts))
    }
    is_empty(): boolean {
        return this._0.is_empty()
    }
    len(): usize {
        return this._0.len()
    }
    get(index: usize): Option<TokenTree> {
        return this._0.get(index)
    }
    public static token_alone(kind: TokenKind, span: Span): TokenStream {
        return TokenStream.new(Vec.of(TokenTree.token_alone(kind, span)))
    }
    public static default(): TokenStream {
        return EMPTY_TOKEN_STREAM.clone()
    }
}

export class TokenTreeCursor {
    constructor(public stream: TokenStream, public next_idx: usize) {}
    public static new(stream: TokenStream) {
        return new TokenTreeCursor(stream, 0)
    }
    curr(): Option<TokenTree> {
        let self = this;
        debug_assert(self.next_idx > 0);
        return self.stream.get(self.next_idx - 1)
    }
    next(): Option<TokenTree> {
        let self = this;
        return self.stream.get(self.next_idx)
    }
    look_ahead(n: usize): Option<TokenTree> {
        let self = this;
        assert_ne(n, 0);
        return self.stream.get(self.next_idx + (n - 1))
    }
    bump() {
        let self = this;
        self.next_idx += 1
    }
    bump_to_end() {
        let self = this;
        self.next_idx = self.stream.len()
    }
}

export class DelimSpan {
    constructor(public open: Span, public close: Span) {}
    public static from_single(sp: Span) {
        return new DelimSpan(sp, sp)
    }
    public static from_pair(open: Span, close: Span) {
        return new DelimSpan(open, close)
    }
    entire() { return Span.to(this.open, this.close) }
}

export class DelimSpacing {
    constructor(public open: Spacing, public close: Spacing) {}
    public static new(open: Spacing, close: Spacing): DelimSpacing {
        return new DelimSpacing(open, close)
    }
}

// Partial translation by rc2ts. Token streams and tree cursor.
import { Arc, Stack, std, LazyLock, DUMMY_SP, Span, Pair, Quad, Some, None, Option, usize, debug_assert, assert_ne, Variant, Vec, pair, quad, token, Delimiter, Token, TokenKind } from "../../../src/stream";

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
    clone() { return this }
    constructor(readonly _0: Arc<Vec<TokenTree>>) {}
    public static new(tts: Vec<TokenTree>): TokenStream {
        return tts.is_empty() ? TokenStream.default() : new TokenStream(Arc.new(tts))
    }
    public is_empty(): boolean {
        return this._0.is_empty()
    }
    public len(): usize {
        return this._0.len()
    }
    public get(index: usize): Option<TokenTree> {
        return this._0.get(index)
    }
    public iter(): TokenStreamIter {
        return TokenStreamIter.new(this)
    }
    public static token_alone(kind: TokenKind, span: Span): TokenStream {
        return TokenStream.new(Vec.of(TokenTree.token_alone(kind, span)))
    }
    public static default(): TokenStream {
        return EMPTY_TOKEN_STREAM.clone()
    }
}

export class TokenStreamIter implements std.Iterator<TokenTree> {
    constructor(readonly _0: std.slice.Iter<TokenTree>) {}
    static new(stream: TokenStream) { return new TokenStreamIter(stream._0.as_slice().iter()) }
    public peek(): Option<TokenTree> { return this._0.as_slice().first() }
    next(this: TokenStreamIter): Option<TokenTree> { return this._0.next() }
    size_hint(): [usize,Option<usize>] { return this._0.size_hint() }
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
        self.next_idx += 1;
    }
    bump_to_end() {
        let self = this;
        self.next_idx = self.stream.len();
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
    public static dummy() { return this.from_single(DUMMY_SP) }
    public entire(): Span {
        let self = this;
        return Span.with_hi(self.open, self.close.hi);
    }
}

export class DelimSpacing {
    constructor(public open: Spacing, public close: Spacing) {}
    public static new(open: Spacing, close: Spacing): DelimSpacing {
        return new DelimSpacing(open, close)
    }
}

export class TokenCursor {
    constructor(public curr: TokenTreeCursor, public stack: Stack<TokenTreeCursor>) {}
    public static new(stream: TokenStream) {
        return new TokenCursor(TokenTreeCursor.new(stream), Stack.new())
    }
    public next_and_bump(): Pair<Token, Spacing> {
        return this.inlined_next_and_bump()
    }
    public look_ahead(n: usize): Option<TokenTree> {
        return this.curr.look_ahead(n)
    }
    public look_ahead_past_close_delim(): Option<TokenTree> {
        return this.stack.last().unwrap().next()
    }
    public clone_enclosing_delim(): TokenTree {
        return this.stack.last().unwrap().curr()!.clone()
    }
    public bump_to_end() {
        let self = this;
        self.curr.bump_to_end()
    }
    public depth(): usize {
        let self = this;
        return self.stack.len()
    }
    public parent_delim_and_span(): Option<{ delim: Delimiter, span: DelimSpan }> {
        let self = this;
        let last = self.stack.last().value;
        let tree = last?.curr();
        if (tree instanceof Quad) {
            let { span, delim } = tree;
            return Some({ delim, span })
        } else { return None }
    }
    public inlined_next_and_bump(): Pair<Token, Spacing> {
        let self = this;
        for (;;) {
            let tree = self.curr.next();
            if (tree) {
                if (!(tree instanceof Quad)) {
                    let { first: tok, second: spacing } = tree;
                    debug_assert(tok instanceof Token && !token.is_delim(tok.kind));
                    let res = new Pair(tok, spacing);
                    self.curr.bump();
                    return res;
                } else {
                    let { span: sp, spacing, delim, tts } = tree;
                    let trees = TokenTreeCursor.new(tts.clone());
                    self.curr.bump();
                    self.stack.push(self.curr);
                    self.curr = trees;
                    if (!token.skip(delim)) {
                        return new Pair(Token.new(token.as_open_token_kind(delim), sp.open), spacing.open);
                    }
                }
            } else {
                let parent = self.stack.pop();
                if (parent) {
                    self.curr = parent;
                    let tree = self.curr.curr();
                    if (!(tree instanceof Quad)) throw Error("parent should be Delimited");
                    let { span, spacing, delim } = tree;
                    if (!token.skip(delim)) {
                        return new Pair(Token.new(token.as_close_token_kind(delim), span.close), spacing.close);
                    }
                } else {
                    return new Pair(Token.new(token.TokenKind.Eof, DUMMY_SP), Spacing.Alone);
                }
            }
        }
    }
}

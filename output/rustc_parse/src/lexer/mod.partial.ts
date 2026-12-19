// Partial translation by rc2ts. Identifiers, comments, punctuation, numbers and quoted strings.
import { AttrStyle } from "../../../rustc_ast/src/ast.partial";
import { TokenKind as token, CommentKind, IdentKind, Token, LitKind, type TokenKindValue, type LitKindValue } from "../../../rustc_ast/src/token.partial";
import * as rustc_lexer from "../../../rustc_lexer/src/lib.partial";
import { Base, DocStyle } from "../../../rustc_lexer/src/lib.partial";
import { lookup, BytePos, Span, Symbol, Mode, utf8, Utf8, diagnostics, TokenPair, Triple, type DiagCtxtHandle, type ParseSess, type str, type usize, type u32, type Option } from "../../../../src/parse-compat";

export enum StripTokens { ShebangAndFrontmatter, Shebang, Nothing }

export class Lexer {
    static lex_token_trees(this: typeof import("./tokentrees.partial").Lexer, psess: ParseSess, src: str, start_pos: BytePos, override_span: Option<Span>, strip_tokens: StripTokens) {
        switch (strip_tokens) {
            case StripTokens.Shebang:
            case StripTokens.ShebangAndFrontmatter: {
                let shebang_len = rustc_lexer.strip_shebang(src);
                if (shebang_len !== null) {
                    src = utf8(src, shebang_len);
                    start_pos = start_pos + BytePos(shebang_len);
                }
                break;
            }
            case StripTokens.Nothing: break;
        }
        let frontmatter_allowed;
        switch (strip_tokens) {
            case StripTokens.ShebangAndFrontmatter: frontmatter_allowed = rustc_lexer.FrontmatterAllowed.Yes; break;
            case StripTokens.Shebang:
            case StripTokens.Nothing: frontmatter_allowed = rustc_lexer.FrontmatterAllowed.No; break;
        }
        let cursor = rustc_lexer.Cursor.new(src, frontmatter_allowed);
        let lexer = new this(psess, start_pos, start_pos, src, cursor, override_span);
        let res = lexer.lex_token_trees(false);
        let {open_spacing: _open_spacing, tts: stream} = res;
        return stream;
    }

    private bytes: Utf8;
    constructor(public psess: ParseSess, public start_pos: BytePos, public pos: BytePos, public readonly src: str, public cursor: rustc_lexer.Cursor, public override_span: Option<Span>) {
        this.bytes = new Utf8(src);
    }

    dcx(): DiagCtxtHandle {
        const self = this;
        return self.psess.dcx();
    }

    mk_sp(lo: BytePos, hi: BytePos): Span {
        const self = this;
        return self.override_span ?? Span.with_root_ctxt(lo, hi);
    }

    next_token_from_cursor(): { tok: Token, space: boolean } {
        const self = this;
        let preceded_by_whitespace = false;
        for (;;) {
            const token0 = self.cursor.advance_token();
            const t = token0.kind;
            const start = self.pos;
            self.pos = self.pos + BytePos(token0.len);
            if (t === rustc_lexer.TokenKind.Whitespace) {
                preceded_by_whitespace = true;
                continue;
            }
            let kind: TokenKindValue;
            if (t === rustc_lexer.TokenKind.Ident) kind = self.ident(start);
            else if (typeof t === "object" && "doc_style" in t) {
                const doc_style = t.doc_style;
                if (!("terminated" in t)) {
                    if (doc_style === null) {
                        preceded_by_whitespace = true;
                        continue;
                    }
                    const content_start = start + BytePos(3);
                    const content = self.str_from(content_start);
                    kind = self.cook_doc_comment(content_start, content, CommentKind.Line, doc_style);
                } else {
                    const terminated = t.terminated;
                    if (!terminated) self.report_unterminated_block_comment(start, doc_style);
                    if (doc_style === null) {
                        preceded_by_whitespace = true;
                        continue;
                    }
                    const content_start = start + BytePos(3);
                    const content_end = self.pos - BytePos(terminated ? 2 : 0);
                    const content = self.str_from_to(content_start, content_end);
                    kind = self.cook_doc_comment(content_start, content, CommentKind.Block, doc_style);
                }
            }
            else if (typeof t !== "number") {
                if (!("suffix_start" in t) || t.tag !== rustc_lexer.TokenKind.Literal) throw Error("token");
                const suffix_start = start + BytePos(t.suffix_start);
                const { kind: lit, symbol } = self.cook_lexer_literal(start, suffix_start, t.kind);
                let suffix = null;
                if (suffix_start < self.pos) {
                    const string = self.str_from(suffix_start);
                    suffix = Symbol.intern(string);
                }
                kind = { tag: token.Literal, value: { kind: lit, symbol, suffix } };
            } else {
                kind = lookup(t, [
                    rustc_lexer.TokenKind.Semi, token.Semi,
                    rustc_lexer.TokenKind.Comma, token.Comma,
                    rustc_lexer.TokenKind.Dot, token.Dot,
                    rustc_lexer.TokenKind.OpenParen, token.OpenParen,
                    rustc_lexer.TokenKind.CloseParen, token.CloseParen,
                    rustc_lexer.TokenKind.OpenBrace, token.OpenBrace,
                    rustc_lexer.TokenKind.CloseBrace, token.CloseBrace,
                    rustc_lexer.TokenKind.OpenBracket, token.OpenBracket,
                    rustc_lexer.TokenKind.CloseBracket, token.CloseBracket,
                    rustc_lexer.TokenKind.At, token.At,
                    rustc_lexer.TokenKind.Pound, token.Pound,
                    rustc_lexer.TokenKind.Tilde, token.Tilde,
                    rustc_lexer.TokenKind.Question, token.Question,
                    rustc_lexer.TokenKind.Colon, token.Colon,
                    rustc_lexer.TokenKind.Dollar, token.Dollar,
                    rustc_lexer.TokenKind.Eq, token.Eq,
                    rustc_lexer.TokenKind.Bang, token.Bang,
                    rustc_lexer.TokenKind.Lt, token.Lt,
                    rustc_lexer.TokenKind.Gt, token.Gt,
                    rustc_lexer.TokenKind.Minus, token.Minus,
                    rustc_lexer.TokenKind.And, token.And,
                    rustc_lexer.TokenKind.Or, token.Or,
                    rustc_lexer.TokenKind.Plus, token.Plus,
                    rustc_lexer.TokenKind.Star, token.Star,
                    rustc_lexer.TokenKind.Slash, token.Slash,
                    rustc_lexer.TokenKind.Caret, token.Caret,
                    rustc_lexer.TokenKind.Percent, token.Percent,
                    rustc_lexer.TokenKind.Eof, token.Eof,
                ]);
            }
            const span = self.mk_sp(start, self.pos);
            return { tok: Token.new(kind, span), space: preceded_by_whitespace };
        }
    }

    ident(start: BytePos): TokenKindValue {
        const self = this;
        const sym = nfc_normalize(self.str_from(start));
        const span = self.mk_sp(start, self.pos);
        self.psess.symbol_gallery.set(sym, span);
        return new TokenPair(token.Ident, sym, IdentKind.Normal);
    }

    cook_doc_comment(content_start: BytePos, content: str, comment_kind: CommentKind, doc_style: DocStyle): TokenKindValue {
        const self = this;
        if (content.includes('\r')) {
            let idx = Buffer.byteLength(content.slice(0,content.indexOf('\r')));
            let span = self.mk_sp(content_start + BytePos(idx), content_start + BytePos(idx+1));
            let block = comment_kind === CommentKind.Block;
            self.dcx().emit_err(diagnostics.CrDocComment(span,block));
        }
        let attr_style = doc_style === DocStyle.Outer ? AttrStyle.Outer : AttrStyle.Inner;
        return new Triple(token.DocComment, comment_kind, attr_style, Symbol.intern(content));
    }

    report_unterminated_block_comment(start: BytePos, doc_style: Option<DocStyle>): never {
        const self = this;
        let msg = doc_style !== null ? "unterminated block doc-comment" : "unterminated block comment";
        const last_bpos = self.pos;
        let err = self.dcx().struct_span_fatal(self.mk_sp(start, last_bpos), msg);
        err.code("E0758");
        return err.emit_fatal();
    }

    cook_lexer_literal(start: BytePos, end: BytePos, kind: rustc_lexer.LiteralKindValue): { kind: LitKindValue, symbol: Symbol } {
        const self = this;
        if ("terminated" in kind && kind.tag === rustc_lexer.LiteralKind.Str) {
            if (!kind.terminated) throw Error("unterminated double quote string");
            return self.cook_quoted(LitKind.Str, Mode.Str, start, end, 1, 1);
        }
        const literal = kind;
        if ("empty_int" in literal && literal.tag === rustc_lexer.LiteralKind.Int) {
            let { base, empty_int } = literal;
            let kind = LitKind.Integer;
            if (empty_int) {
                let span = self.mk_sp(start, end);
                self.dcx().emit_err(diagnostics.NoDigitsLiteral(span));
            }
            else if (base === Base.Binary || base === Base.Octal) {
                let s = self.str_from_to(start + BytePos(2), end);
                for (let idx = 0; idx < s.length; idx++) {
                    let c = s[idx];
                    let span = self.mk_sp(start + BytePos(2 + idx), start + BytePos(2 + idx + c.length));
                    if (c !== '_' && Number(c) >= base) {
                        self.dcx().emit_err(diagnostics.InvalidDigitLiteral(span, base));
                    }
                }
            }
            return { kind, symbol: self.symbol_from_to(start, end) };
        }
        if ("empty_exponent" in literal && literal.tag === rustc_lexer.LiteralKind.Float) {
            let { base, empty_exponent } = literal;
            let kind = LitKind.Float;
            if (empty_exponent) {
                let span = self.mk_sp(start, self.pos);
                self.dcx().emit_err(diagnostics.EmptyExponentFloat(span));
            }
            let name = base === Base.Hexadecimal ? "hexadecimal" : base === Base.Octal ? "octal" : base === Base.Binary ? "binary" : null;
            if (name !== null) {
                let span = self.mk_sp(start, end);
                self.dcx().emit_err(diagnostics.FloatLiteralUnsupportedBase(span, name));
            }
            return { kind, symbol: self.symbol_from_to(start, end) };
        }
        throw Error("literal");
    }

    src_index(pos: BytePos): usize {
        const self = this;
        return pos - self.start_pos;
    }

    str_from(start: BytePos): str {
        const self = this;
        return self.str_from_to(start, self.pos);
    }

    symbol_from_to(start: BytePos, end: BytePos): Symbol {
        const self = this;
        return Symbol.intern(self.str_from_to(start, end));
    }

    str_from_to(start: BytePos, end: BytePos): str {
        const self = this;
        return self.bytes.slice(self.src_index(start), self.src_index(end));
    }

    str_from_to_end(start: BytePos): str {
        const self = this;
        return self.bytes.slice(self.src_index(start));
    }

    cook_quoted(kind: LitKindValue, mode: Mode, start: BytePos, end: BytePos, prefix_len: u32, postfix_len: u32): { kind: LitKindValue, symbol: Symbol } {
        const self = this;
        const content_start = start + BytePos(prefix_len);
        const content_end = end - BytePos(postfix_len);
        const lit_content = self.str_from_to(content_start, content_end);
        const sym = typeof kind === "number" || kind.tag !== LitKind.Err ? Symbol.intern(lit_content) : self.symbol_from_to(start, end);
        return { kind, symbol: sym };
    }
}

export function nfc_normalize(string: str): Symbol {
    const normalized_str = String(string.normalize("NFC"));
    return normalized_str === string ? Symbol.intern(string) : Symbol.intern(normalized_str);
}

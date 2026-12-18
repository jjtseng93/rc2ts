import { Token, open_delim, close_delim, skip, TokenKindValue as TokenKind } from "../../../rustc_ast/src/token.partial";
import { Spacing, TokenCursor, TokenStream } from "../../../rustc_ast/src/tokenstream.partial";
import { TokenTypeSet, ExpKeywordPair, ExpTokenPair, TokenType } from "./token_type.partial";
import { Span, Symbol, ErrorGuaranteed, u16, u32, str, ParseSess, token_eq } from "../../../../src/parse-compat";
import { Pair, Option, debug_assert } from "../../../../src/stream";

export enum Recovery {
    Allowed,
    Forbidden,
}

interface ClosureSpans {
    whole_closure: Span,
    closing_pipe: Span,
    body: Span,
}

export class Parser {
    public token: Token = Token.dummy();
    token_spacing: Spacing = Spacing.Alone;
    public prev_token: Token = Token.dummy();
    public capture_cfg: boolean = false;
    expected_token_types: TokenTypeSet = TokenTypeSet.new();
    num_bump_calls: u32 = 0;
    break_last_token: u32 = 0;
    unmatched_angle_bracket_count: u16 = 0;
    angle_bracket_nesting: u16 = 0;
    parsing_generics: boolean = false;
    last_unexpected_token_span: Option<Span> = null;
    current_closure: Option<ClosureSpans> = null;
    recovery: Recovery = Recovery.Allowed;
    in_fn_body: boolean = false;
    public fn_body_missing_semi_guar: Option<ErrorGuaranteed> = null;
    constructor(public psess: ParseSess, public token_cursor: TokenCursor, public subparser_name: Option<str>) {}

    public static new(psess: ParseSess, stream: TokenStream, subparser_name: Option<str>) {
        let parser = new Parser(psess, TokenCursor.new(stream), subparser_name);
        parser.bump();
        parser.num_bump_calls = 0;
        return parser;
    }

    may_recover(): boolean {
        let self = this;
        return self.recovery === Recovery.Allowed;
    }

    public check(exp: ExpTokenPair): boolean {
        let self = this;
        let is_present = token_eq(self.token.kind, exp.tok);
        if (!is_present) {
            self.expected_token_types.insert(exp.token_type);
        }
        return is_present;
    }

    check_noexpect(tok: TokenKind): boolean {
        let self = this;
        return token_eq(self.token.kind, tok);
    }

    eat_noexpect(tok: TokenKind): boolean {
        let self = this;
        let is_present = self.check_noexpect(tok);
        if (is_present) {
            self.bump();
        }
        return is_present;
    }

    public eat(exp: ExpTokenPair): boolean {
        let self = this;
        let is_present = self.check(exp);
        if (is_present) {
            self.bump();
        }
        return is_present;
    }

    check_keyword(exp: ExpKeywordPair): boolean {
        let self = this;
        let is_keyword = self.token.is_keyword(exp.kw);
        if (!is_keyword) {
            self.expected_token_types.insert(exp.token_type);
        }
        return is_keyword;
    }

    public eat_keyword(exp: ExpKeywordPair): boolean {
        let self = this;
        let is_keyword = self.check_keyword(exp);
        if (is_keyword) {
            self.bump();
        }
        return is_keyword;
    }

    public eat_keyword_noexpect(kw: Symbol): boolean {
        let self = this;
        let is_keyword = self.token.is_keyword(kw);
        if (is_keyword) {
            self.bump();
        }
        return is_keyword;
    }

    eat_forced_keyword_noexpect(kw: Symbol): boolean {
        let self = this;
        if (self.token.is_forced_keyword(kw)) {
            self.bump();
            return true;
        }
        return false;
    }

    check_or_expected(ok: boolean, token_type: TokenType): boolean {
        let self = this;
        if (!ok) {
            self.expected_token_types.insert(token_type);
        }
        return ok;
    }

    check_ident(): boolean {
        let self = this;
        return self.check_or_expected(self.token.is_ident(), TokenType.Ident);
    }

    bump_with(next: Pair<Token, Spacing>) {
        let self = this;
        self.inlined_bump_with(next);
    }

    inlined_bump_with({ first: next_token, second: next_spacing }: Pair<Token, Spacing>) {
        let self = this;
        if (!(next_token instanceof Token)) throw Error("token");
        self.prev_token = self.token;
        self.token = Token.new(next_token.kind, next_token.span);
        self.token_spacing = Number(next_spacing);
        self.expected_token_types.clear();
    }

    public bump() {
        let self = this;
        let next = self.token_cursor.inlined_next_and_bump();
        if (!(next.first instanceof Token)) throw Error("token");
        self.num_bump_calls += 1;
        self.break_last_token = 0;
        if (Span.is_dummy(next.first.span)) {
            let fallback_span = self.token.span;
            next = new Pair(Token.new(next.first.kind, fallback_span), next.second);
        }
        let kind = next.first.kind;
        let delim = open_delim(kind) ?? close_delim(kind);
        debug_assert(delim === null || !skip(delim));
        self.inlined_bump_with(next);
    }
}

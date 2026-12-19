import { clone, looks } from "../../../../src/parse-cursor";
import { DelimArgs, Const, Safety, CoroutineMarker, CoroutineKind, Extern, Visibility, VisibilityKind } from "../../../rustc_ast/src/ast.partial";
import { IdentKind, Token, TokenKind as K, break_two_token_op, ident_of_kind_is_reserved, open_delim, close_delim, skip, TokenKindValue as TokenKind } from "../../../rustc_ast/src/token.partial";
import { Spacing, TokenCursor, TokenStream, TokenTree } from "../../../rustc_ast/src/tokenstream.partial";
import { exp, TokenTypeSet, ExpKeywordPair, ExpTokenPair, TokenType } from "./token_type.partial";
import { Ident, Span, Symbol, ErrorGuaranteed, u16, u32, str, ParseSess, Ok, Case, token_eq, eq_ignore_ascii_case } from "../../../../src/parse-compat";
import { Ctor, usize, Pair, Quad, Vec, Option, Err, debug_assert, assert, Box, Delimited, unexpected_any } from "../../../../src/stream";

export enum Capturing {
    No,
    Yes,
}
interface CaptureState { capturing: Capturing, }

export enum Recovery {
    Allowed,
    Forbidden,
}

export enum ForceCollect {
    Yes,
    No,
}

export enum Trailing {
    No,
    Yes,
}

export enum AllowConstBlockItems {
    Yes,
    No,
    DoesNotMatter,
}

export enum FollowedByType {
    Yes,
    No,
}

type PResult<T> = T;
type FnMut<P,T> = (p:P) => T;
type ThinVec<T> = T[];
enum Recovered { No }
export class SeqSep {
    constructor(public sep: Option<ExpTokenPair>, public trailing_sep_allowed: boolean) {}
    static trailing_allowed(sep: ExpTokenPair): SeqSep {
        return new SeqSep(sep, true);
    }
    static none(): SeqSep {
        return new SeqSep(null, false);
    }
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
    constructor(public psess: ParseSess, public token_cursor: TokenCursor, public subparser_name: Option<str>, public capture_state: CaptureState) {}

    public static new<P extends Parser>(this: Ctor<typeof Parser, P>, psess: ParseSess, stream: TokenStream, subparser_name: Option<str>) {
        let parser = new this(psess, TokenCursor.new(stream), subparser_name, { capturing: Capturing.No });
        parser.bump();
        parser.num_bump_calls = 0;
        return parser;
    }

    may_recover(): boolean {
        let self = this;
        return self.recovery === Recovery.Allowed;
    }

    public parse_ident(): Ident {
        let self = this;
        return self.parse_ident_common(self.may_recover());
    }

    parse_ident_common(recover: boolean): Ident {
        let self = this;
        let { id: ident, kind } = self.ident_or_err(recover);
        if (ident_of_kind_is_reserved(ident, kind)) {
            let err = self.psess.expected_ident_found_err(self.token.span);
            if (recover && kind !== IdentKind.ForcedKeyword) {
                err.emit();
            } else {
                return Err(err.error);
            }
        }
        self.bump();
        return Ok(ident);
    }

    public parse_visibility(fbt: FollowedByType): Visibility {
        let self = this;
        if (!self.eat_keyword(exp.Pub)) {
            return { span: Span.shrink_to_lo(self.token.span), kind: VisibilityKind.Inherited };
        }
        let lo = self.prev_token.span;
        if (self.check(exp.OpenParen)) return unexpected_any();
        return { span: lo, kind: VisibilityKind.Public };
    }

    ident_or_err(recover: boolean): { id: Ident, kind: IdentKind } {
        let self = this;
        let ident = self.token.ident();
        return ident !== null ? Ok(ident) : self.psess.expected_ident_found(self.token.span, recover);
    }

    public check(exp: ExpTokenPair): boolean {
        let self = this;
        let is_present = self.check_noexpect(exp.tok);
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

    break_and_eat(exp: ExpTokenPair): boolean {
        let self = this;
        if (self.check_noexpect(exp.tok)) {
            self.bump();
            return true;
        }
        let pair = break_two_token_op(self.token.kind, 1);
        if (pair !== null && pair[0] === exp.tok) {
            let [first, second] = pair;
            let first_span = Span.start_point(self.token.span);
            let second_span = Span.with_lo(self.token.span, first_span.hi);
            self.token = Token.new(first, first_span);
            self.break_last_token += 1;
            self.bump_with(new Pair(Token.new(second, second_span), self.token_spacing));
            return true;
        }
        self.expected_token_types.insert(exp.token_type);
        return false;
    }

    eat_lt(): boolean {
        let self = this;
        let ate = self.break_and_eat(exp.Lt);
        if (ate) {
            self.unmatched_angle_bracket_count += 1;
        }
        return ate;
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

    check_path(): boolean {
        let self = this;
        return self.check_or_expected(self.token.is_path_start(), TokenType.Path);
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
        if (!(next instanceof Pair) || !(next.first instanceof Token)) throw Error("token");
        let kind = next.first.kind;
        let delim = open_delim(kind) ?? close_delim(kind);
        debug_assert(delim === null || !skip(delim));
        self.inlined_bump_with(next);
    }

    parse_delim_args(): Box<DelimArgs> {
        let self = this;
        let args = self.parse_delim_args_inner();
        if (args !== null) {
            return Ok(Box.new(args));
        } else { return unexpected_any(); }
    }

    parse_delim_args_inner(): Option<DelimArgs> {
        let self = this;
        let delimited = self.check(exp.OpenParen) || self.check(exp.OpenBracket) || self.check(exp.OpenBrace);
        if (!delimited) return null;
        let { dspan, delim, tokens } = Delimited(self.parse_token_tree());
        return new DelimArgs(dspan, delim, tokens);
    }

    public parse_token_tree(): TokenTree {
        let self = this;
        if (open_delim(self.token.kind) !== null) {
            let tree = self.token_cursor.clone_enclosing_delim();
            debug_assert(tree instanceof Quad);
            let target_depth = self.token_cursor.depth() - 1;
            if (self.capture_state.capturing === Capturing.No) {
                self.token_cursor.bump_to_end();
                self.bump();
                debug_assert(self.token_cursor.depth() === target_depth);
            } else {
                for (;;) {
                    self.bump();
                    if (self.token_cursor.depth() === target_depth) {
                        break;
                    }
                }
            }
            debug_assert(close_delim(self.token.kind) !== null);
            self.bump();
            return tree;
        } else {
            assert(!(close_delim(self.token.kind) !== null || self.token.kind === K.Eof));
            let prev_spacing = self.token_spacing;
            self.bump();
            return TokenTree.Token(self.prev_token, prev_spacing);
        }
    }

    public clone_enclosing_delim(): TokenTree {
        let self = this;
        return self.token_cursor.clone_enclosing_delim();
    }

    public parse_tokens(): TokenStream {
        let self = this;
        let result = Vec.new<TokenTree>();
        for (;;) {
            if ((close_delim(self.token.kind) !== null || self.token.kind === K.Eof)) {
                break;
            } else {
                result.push(self.parse_token_tree());
            }
        }
        return TokenStream.new(result);
    }

    public look_ahead<R>(dist: usize, looker: (token: Token) => R): R {
        let self = this;
        if (dist === 0) {
            return looker(self.token);
        }
        let cursor = clone(self.token_cursor);
        let i = 0;
        let token = Token.dummy();
        while (i < dist) {
            token = cursor.next_and_bump().first;
            if (!(token instanceof Token)) throw Error("token");
            let delim = open_delim(token.kind) ?? close_delim(token.kind);
            if (delim !== null && skip(delim)) {
                continue;
            }
            i += 1;
        }
        return looker(token);
    }

    check_path_sep_and_look_ahead(looker: (token: Token) => boolean): boolean {
        let self = this;
        if (self.check(exp.PathSep)) {
            if (self.may_recover() && self.look_ahead(1, looks(K.Colon))) {
                debug_assert(!self.look_ahead(1, looker), "Looker must not match on colon");
                return self.look_ahead(2, looker);
            } else {
                return self.look_ahead(1, looker);
            }
        } else {
            return false;
        }
    }

    is_import_coupler(): boolean {
        let self = this;
        return self.check_path_sep_and_look_ahead(looks(K.OpenBrace, K.Star));
    }

    public clear_expected_token_types() {
        let self = this;
        self.expected_token_types.clear();
    }

    public approx_token_stream_pos(): u32 {
        let self = this;
        return self.num_bump_calls;
    }

    check_keyword_case(exp: ExpKeywordPair, $case: Case): boolean {
        let self = this;
        if (self.check_keyword(exp)) return true;
        if ($case === Case.Insensitive) {
            let ident = self.token.non_raw_ident();
            if (ident && eq_ignore_ascii_case(ident.name, exp.kw)) {
                return true;
            }
        }
        return false;
    }

    eat_keyword_case(exp: ExpKeywordPair, $case: Case): boolean {
        let self = this;
        if (self.eat_keyword(exp)) return true;
        if ($case === Case.Insensitive) {
            let ident = self.token.non_raw_ident();
            if (ident && eq_ignore_ascii_case(ident.name, exp.kw)) {
                self.psess.bad_case(self.token.span, exp.kw);
                self.bump();
                return true;
            }
        }
        return false;
    }

    public token_uninterpolated_span(): Span {
        let self = this;
        return self.token.span;
    }

    public prev_token_uninterpolated_span(): Span {
        let self = this;
        return self.prev_token.span;
    }

    check_const_closure(): boolean {
        let self = this;
        return self.token.is_keyword(exp.Const.kw) &&
            self.look_ahead(1, looks(K.OrOr, K.Or, exp.Move.kw, exp.Use.kw, exp.Static.kw));
    }

    parse_constness($case: Case): Const {
        let self = this;
        return self.parse_constness_($case, false);
    }

    parse_constness_($case: Case, is_closure: boolean): Const {
        let self = this;
        if (self.check_const_closure() === is_closure && !self.look_ahead(1, looks(K.OpenBrace)) && self.eat_keyword_case(exp.Const, $case)) {
            return Const.Yes(self.prev_token_uninterpolated_span());
        }
        return Const.No;
    }

    parse_coroutine_marker($case: Case): Option<CoroutineMarker> {
        let self = this;
        let span = self.token_uninterpolated_span();
        if (self.eat_keyword_case(exp.Async, $case)) {
            if (Span.at_least_rust_2024(self.token_uninterpolated_span()) && self.eat_keyword_case(exp.Gen, $case)) {
                let gen_span = self.prev_token_uninterpolated_span();
                return CoroutineMarker.new(CoroutineKind.AsyncGen, Span.to(span, gen_span));
            }
            return CoroutineMarker.new(CoroutineKind.Async, span);
        }
        if (Span.at_least_rust_2024(self.token_uninterpolated_span()) && self.eat_keyword_case(exp.Gen, $case)) {
            return CoroutineMarker.new(CoroutineKind.Gen, span);
        }
        return null;
    }

    parse_safety($case: Case): Safety {
        let self = this;
        if (self.eat_keyword_case(exp.Unsafe, $case)) {
            return Safety.Unsafe(self.prev_token_uninterpolated_span());
        }
        if (self.eat_keyword_case(exp.Safe, $case)) {
            return Safety.Safe(self.prev_token_uninterpolated_span());
        }
        return Safety.Default;
    }

    parse_extern($case: Case): Extern {
        let self = this;
        if (self.eat_keyword_case(exp.Extern, $case)) {
            return unexpected_any();
        }
        return Extern.None;
    }

    public expect(exp: ExpTokenPair): PResult<Recovered> {
        let self = this;
        if (self.expected_token_types.is_empty()) {
            if (self.check_noexpect(exp.tok)) {
                self.bump();
                return Recovered.No;
            } else {
                return unexpected_any();
            }
        } else {
            return self.expect_one_of([exp], []);
        }
    }

    expect_one_of(edible: ExpTokenPair[], inedible: ExpTokenPair[]): PResult<Recovered> {
        let self = this;
        if (edible.some(exp => self.check_noexpect(exp.tok))) {
            self.bump();
            return Recovered.No;
        }
        if (inedible.some(exp => self.check_noexpect(exp.tok))) {
            return Recovered.No;
        }
        return unexpected_any();
    }

    expect_any_with_type(closes_expected: ExpTokenPair[], closes_not_expected: TokenKind[]): boolean {
        let self = this;
        return closes_expected.some(close => self.check(close)) || closes_not_expected.some(k => self.check_noexpect(k));
    }

    parse_seq_to_before_tokens<T>(closes_expected: ExpTokenPair[], closes_not_expected: TokenKind[], sep: SeqSep, f: FnMut<this, PResult<T>>): PResult<[ThinVec<T>,Trailing,Recovered]> {
        let self = this;
        let first = true;
        let recovered = Recovered.No;
        let trailing: Trailing = Trailing.No;
        let v = new Array<T>();
        while (!self.expect_any_with_type(closes_expected, closes_not_expected)) {
            if ((close_delim(self.token.kind) !== null || self.token.kind === K.Eof)) {
                break;
            }
            if (sep.sep !== null) {
                let exp = sep.sep;
                if (first) {
                    first = false;
                } else {
                    self.expect(exp);
                    self.current_closure = null;
                }
            }
            if (sep.trailing_sep_allowed && self.expect_any_with_type(closes_expected, closes_not_expected)) {
                trailing = Trailing.Yes;
                break;
            }
            let t = f(self);
            v.push(t);
        }
        return [v, trailing, recovered];
    }

    parse_seq_to_before_end<T>(close: ExpTokenPair, sep: SeqSep, f: FnMut<this, PResult<T>>): PResult<[ThinVec<T>,Trailing,Recovered]> {
        let self = this;
        return self.parse_seq_to_before_tokens([close], [], sep, f);
    }

    parse_seq_to_end<T>(close: ExpTokenPair, sep: SeqSep, f: FnMut<this, PResult<T>>): PResult<[ThinVec<T>,Trailing]> {
        let self = this;
        let [val, trailing, recovered] = self.parse_seq_to_before_end(close, sep, f);
        if (recovered === Recovered.No && !self.eat(close)) {
            unexpected_any();
        }
        return [val, trailing];
    }

    parse_unspanned_seq<T>(open: ExpTokenPair, close: ExpTokenPair, sep: SeqSep, f: FnMut<this, PResult<T>>): PResult<[ThinVec<T>,Trailing]> {
        let self = this;
        self.expect(open);
        return self.parse_seq_to_end(close, sep, f);
    }

    parse_delim_comma_seq<T>(open: ExpTokenPair, close: ExpTokenPair, f: FnMut<this, PResult<T>>): PResult<[ThinVec<T>,Trailing]> {
        let self = this;
        return self.parse_unspanned_seq(open, close, SeqSep.trailing_allowed(exp.Comma), f);
    }

    public parse_paren_comma_seq<T>(f: FnMut<this, PResult<T>>): PResult<[ThinVec<T>,Trailing]> {
        let self = this;
        return self.parse_delim_comma_seq(exp.OpenParen, exp.CloseParen, f);
    }
}

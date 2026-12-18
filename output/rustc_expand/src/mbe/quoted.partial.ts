import { Delimiter, IdentKind, NonterminalKind, Token, token, DelimSpacing, DelimSpan, Features, exp, Parser, Session, Edition, Ident, Span, kw, Vec, Option, None, debug_assert, Quad, open_delim, close_delim, is_delim, invalid } from "../../../../src/quoted";
import { count_metavar_decls } from "./macro_parser.partial";
import { KleeneOp, KleeneToken, TokenTree } from "../mbe.partial";

export enum RulePart {
    Pattern,
    Body,
}

function parse(parser: Parser, part: RulePart, sess: Session, features: Features, edition: Edition): Vec<TokenTree> {
    let result: Vec<TokenTree> = [];
    while (close_delim(parser.token.kind) === null && parser.token.kind !== token.Eof) {
        result.push(parse_tree(parser, part, sess, features, edition));
    }
    return result;
}

export function parse_one_tt(parser: Parser, part: RulePart, sess: Session, features: Features, edition: Edition): TokenTree {
    if (open_delim(parser.token.kind) === null) {
        let token = parser.token;
        parser.bump();
        return TokenTree.Token(token);
    }
    let {dspan, dspacing, delim, inner: tts} = parse_delimited(parser, parseGroup(part, sess, features, edition));
    return TokenTree.Delimited(dspan, dspacing, { delim, tts });
}

function parseGroup(part: RulePart, sess: Session, features: Features, edition: Edition) {
    return (parser: Parser) => parse(parser, part, sess, features, edition);
}

function parse_delimited<R>(parser: Parser, f: (parser: Parser) => R): {dspan: DelimSpan, dspacing: DelimSpacing, delim: Delimiter, inner: R} {
    debug_assert(open_delim(parser.token.kind) !== null);
    let tree = parser.clone_enclosing_delim();
    if (!(tree instanceof Quad)) return invalid();
    let {first: dspan, second: dspacing, third: delim} = tree;
    if (!(dspan instanceof DelimSpan) || typeof delim !== "number") return invalid();
    parser.bump();
    let inner = f(parser);
    debug_assert(close_delim(parser.token.kind) === delim);
    parser.bump();
    return {dspan, dspacing, delim, inner};
}

function parse_tree(parser: Parser, part: RulePart, sess: Session, features: Features, edition: Edition): TokenTree {
    if (!parser.eat(exp.Dollar)) {
        if (open_delim(parser.token.kind) === null) {
            parser.bump();
            return TokenTree.Token(parser.prev_token);
        } else {
            let {dspan, dspacing, delim, inner: tts} = parse_delimited(parser, parseGroup(part, sess, features, edition));
            return TokenTree.Delimited(dspan, dspacing, { delim, tts });
        }
    }
    let dollar = parser.prev_token;
    if (parser.eat(exp.OpenParen)) {
        let open_span = parser.prev_token.span;
        let sequence = parse(parser, part, sess, features, edition);
        debug_assert(parser.token.kind === token.CloseParen);
        parser.bump();
        let close_span = parser.prev_token.span;
        let delim_span = new DelimSpan(open_span, close_span);
        let {separator, kleene} = parse_sep_and_kleene_op(parser, delim_span.entire(), sess);
        let num_captures = part === RulePart.Pattern ? count_metavar_decls(sequence) : 0;
        return TokenTree.Sequence(delim_span, { tts: sequence, separator, kleene, num_captures });
    }
    if (parser.token.is_ident()) return parse_dollar_ident(parser, sess, edition, part, dollar.span);
    return invalid();
}

function parse_dollar_ident(parser: Parser, sess: Session, edition: Edition, part: RulePart, dollar_span: Span): TokenTree {
    let {id: ident, kind} = parser.token.ident()!;
    let span = Span.with_lo(ident.span, dollar_span.lo);
    parser.bump();
    if (ident.name === kw.Crate && (kind === IdentKind.Normal || kind === IdentKind.ForcedKeyword)) {
        return TokenTree.Token(Token.new({tag: token.Ident, first: kw.DollarCrate, second: kind}, span));
    }
    switch (part) {
        case RulePart.Pattern: return parse_metavar_decl(parser, sess, edition, span, ident);
        case RulePart.Body: return TokenTree.MetaVar(span, ident);
    }
}

function parse_metavar_decl(parser: Parser, sess: Session, edition: Edition, metavar_span: Span, ident: Ident): TokenTree {
    if (!parser.eat(exp.Colon)) return invalid();
    let fragment = parser.token.ident()?.id;
    if (!fragment) return invalid();
    parser.bump();
    let span = Span.with_lo(parser.prev_token.span, metavar_span.lo);
    let kind = NonterminalKind.from_symbol(fragment.name, edition);
    return TokenTree.MetaVarDecl({ span, name: ident, kind });
}

function parse_sep_and_kleene_op(parser: Parser, span: Span, sess: Session): {separator: Option<Token>, kleene: KleeneToken} {
    function kleene_op(t: Token): Option<KleeneOp> {
        switch (t.kind) {
            case token.Star: return KleeneOp.ZeroOrMore;
            case token.Plus: return KleeneOp.OneOrMore;
            case token.Question: return KleeneOp.ZeroOrOne;
            default: return None;
        }
    }
    let op = kleene_op(parser.token);
    if (op !== None) {
        let token = parser.token;
        parser.bump();
        return {separator: None, kleene: KleeneToken.new(op, token.span)};
    } else {
        if (is_delim(parser.token.kind) || parser.token.kind === token.Eof) return invalid();
        op = parser.look_ahead(1, kleene_op);
        if (op === None || op === KleeneOp.ZeroOrOne) return invalid();
        let separator = parser.token;
        parser.bump();
        let kleene = parser.token;
        parser.bump();
        return {separator, kleene: KleeneToken.new(op, kleene.span)};
    }
}

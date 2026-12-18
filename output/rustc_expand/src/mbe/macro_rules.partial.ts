import { usize, Option, Some, None, Result, MatchResult, ErrorGuaranteed, tree_span, ast, Cow, TokenStream, ParseSess, NamedParseResult, TtParser, Recovery, parser_from_cx, Ok, Err, CanRetry, NodeId, Features, exp, Parser, Session, Edition, Ident, Span, MatcherLoc, RulePart, parse_one_tt, mbe, token, Vec, Locs, tag, span as delim_span, check_emission, dummy_syn_ext, rustc_parse, macro_parser } from "../../../../src/rules";

export type MacroRule = { tag: "Func", lhs: Locs<MatcherLoc>, lhs_span: Span, rhs: mbe.TokenTree };

export interface MacroRulesMacroExpander {
    node_id: NodeId,
    name: Ident,
    span: Span,
    rules: Vec<MacroRule>,
    macro_rules: boolean,
}

export enum WhichMatcher {
    Args,
    Body,
    FOR_FUNC = Body,
    FOR_DERIVE = Body,
}

export interface Tracker {
    prepare(which_matcher: WhichMatcher, matcher: Locs<MatcherLoc>): void;
    before_match_loc(parser: TtParser, matcher: MatcherLoc): void;
    matched_one(parser: Cow<Parser>, loc_index: usize): void;
    after_arm(result: NamedParseResult): void;
    failure(parser: Cow<Parser>): void;
    ambiguity(parser: Cow<Parser>): void;
    description(): string;
    recovery(): Recovery;
}

export class NoopTracker implements Tracker {
    prepare(_which_matcher: WhichMatcher, _matcher: Locs<MatcherLoc>) {}
    before_match_loc(_parser: TtParser, _matcher: MatcherLoc) {}
    matched_one(_parser: Cow<Parser>, _loc_index: usize) {}
    after_arm(_result: NamedParseResult) {}
    failure(_parser: Cow<Parser>) {}
    ambiguity(_parser: Cow<Parser>) {}
    description(): string { return "none"; }
    recovery(): Recovery { return Recovery.Forbidden; }
}

export function try_match_macro<T extends Tracker>(psess: ParseSess, arg: TokenStream, rules: Vec<MacroRule>, track: T): Result<MatchResult, CanRetry> {
    let parser = parser_from_cx(psess, arg.clone(), track.recovery());
    let tt_parser = TtParser.new();
    let i = 0;
    for (let rule of rules) {
        let { lhs } = rule;
        track.prepare(WhichMatcher.FOR_FUNC, lhs);
        let result = tt_parser.parse_tt(Cow.Borrowed(parser), lhs, track);
        track.after_arm(result);
        switch (result.tag) {
            case "Success": {
                let named_matches = result.matches;
                return Ok(i, named_matches);
            }
            case "Failure": break;
            case "Ambiguity": return Err(CanRetry.Yes);
        }
        i++;
    }
    return Err(CanRetry.Yes);
}

export function compile_declarative_macro(sess: Session, features: Features, macro_def: ast.MacroDef, ident: Ident, span: Span, node_id: NodeId, edition: Edition): MacroRulesMacroExpander {
    let macro_rules = macro_def.macro_rules;
    let exp_sep = macro_rules ? exp.Semi : exp.Comma;
    let body = macro_def.body.tokens.clone();
    let p = Parser.new(sess.psess, body, rustc_parse.MACRO_ARGUMENTS);
    let rules: Vec<MacroRule> = [];
    while (p.token.kind !== token.Eof) {
        let lhs_tt = parse_one_tt(p, RulePart.Pattern, sess, features, edition);
        if (!p.eat(exp.FatArrow)) return dummy_syn_ext();
        let guar = check_no_eof(sess, p, "expected right-hand side of macro rule");
        if (guar) return dummy_syn_ext(guar);
        let rhs = parse_one_tt(p, RulePart.Body, sess, features, edition);
        check_emission(check_rhs(sess, rhs));
        if (lhs_tt.tag !== "Delimited") return dummy_syn_ext();
        let lhs_span = delim_span(lhs_tt.dspan);
        let delimited = lhs_tt.delimited;
        check_lhs_no_empty_seq(sess, delimited.tts);
        let lhs = macro_parser.compute_locs(delimited.tts);
        rules.push({tag: "Func", lhs, lhs_span, rhs});
        if (p.check(exp.Eof)) break;
        if (!p.eat(exp_sep)) return dummy_syn_ext();
    }
    if (!rules.length) {
        let guar = sess.dcx().span_err(span, "macros must contain at least one rule");
        return dummy_syn_ext(guar);
    }
    let expander: MacroRulesMacroExpander = { name: ident, span, node_id, rules, macro_rules };
    return expander;
}

function check_no_eof(sess: Session, p: Parser, msg: string): Option<ErrorGuaranteed> {
    if (p.check(exp.Eof)) {
        let err_sp = Span.shrink_to_hi(p.token.span);
        let guar = sess.dcx().struct_span_err(err_sp, "macro definition ended unexpectedly").with_span_label(err_sp, msg).emit_err();
        return Some(guar);
    }
    return None;
}

function check_rhs(sess: Session, rhs: mbe.TokenTree): Result<null, ErrorGuaranteed> {
    if (rhs.tag !== "Delimited") return sess.dcx().span_err(tree_span(rhs), "macro rhs must be delimited");
    return None;
}

function is_empty_token_tree(sess: Session, seq: mbe.SequenceRepetition): boolean {
    if (seq.separator !== null) return false;
    let is_empty = true;
    for (let tt of seq.tts) {
        if (tt.tag === "Token" && tag(tt.token.kind) === token.DocComment) continue;
        if (tt.tag === "Sequence") {
            let sub_seq = tt.seq;
            if (sub_seq.kleene.op === mbe.KleeneOp.ZeroOrMore || sub_seq.kleene.op === mbe.KleeneOp.ZeroOrOne) continue;
        }
        is_empty = false;
    }
    return is_empty;
}

function check_lhs_no_empty_seq(sess: Session, tts: Vec<mbe.TokenTree>) {
    for (let tt of tts) {
        if (tt.tag === "Delimited") {
            let del = tt.delimited;
            check_lhs_no_empty_seq(sess, del.tts);
        }
        if (tt.tag === "Sequence") {
            let seq = tt.seq;
            if (is_empty_token_tree(sess, seq)) {
                let sp = delim_span(tt.dspan);
                let err = sess.dcx().struct_span_err(sp, "repetition matches empty token tree");
                throw err.emit_err();
            }
            check_lhs_no_empty_seq(sess, seq.tts);
        }
    }
}

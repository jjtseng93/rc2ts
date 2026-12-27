import { ExtCtxt, DUMMY_NODE_ID, Transparency, usize, Option, Some, None, Result, MatchResult, ErrorGuaranteed, tree_span, ast, Cow, TokenStream, ParseSess, NamedParseResult, TtParser, Recovery, parser_from_cx, Ok, Err, CanRetry, NodeId, Features, exp, Parser, Session, Edition, Ident, Span, MatcherLoc, RulePart, parse_one_tt, mbe, token, Vec, Locs, Triple, span as delim_span, check_emission, dummy_syn_ext, rustc_parse, macro_parser, AstFragment, AstFragmentKind, ensure_complete_parse, parse_ast_fragment, name } from "../../../../src/rules";

export class MacroRule {
    constructor(public tag: "Func", public lhs: Locs<MatcherLoc>, public lhs_span: Span, public rhs: mbe.TokenTree) {}
}

export interface MacroRulesMacroExpander {
    node_id: NodeId,
    name: Ident,
    span: Span,
    transparency: Transparency,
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

export interface ParserAnyMacro {
    make(kind: AstFragmentKind): AstFragment;
    parser: Parser,
    site_span: Span,
    macro_ident: Ident,
    lint_node_id: NodeId,
    is_trailing_mac: boolean,
    arm_span: Span,
    is_local: boolean,
    bindings: Vec<MacroRule>,
    matched_rule_bindings: Locs<MatcherLoc>,
}

function make(this: ParserAnyMacro, kind: AstFragmentKind): AstFragment {
    let { site_span, macro_ident, parser } = this;
    let fragment = parse_ast_fragment(parser,kind);
    if (kind === AstFragmentKind.Expr && parser.token.kind === token.Semi) {
        parser.bump();
    }
    let path = ast.Path.from_ident(macro_ident.with_span_pos(site_span));
    ensure_complete_parse(parser, path, name(kind), site_span);
    return fragment;
}

export const ParserAnyMacro = {
    from_tts(cx: ExtCtxt, tts: TokenStream, site_span: Span, arm_span: Span, is_local: boolean, macro_ident: Ident, bindings: Vec<MacroRule>, matched_rule_bindings: Locs<MatcherLoc>): ParserAnyMacro {
        return {
            make,
            parser: Parser.new(cx.sess.psess, tts, None),
            site_span,
            macro_ident,
            lint_node_id: cx.current_expansion.lint_node_id,
            is_trailing_mac: cx.current_expansion.is_trailing_mac,
            arm_span,
            is_local,
            bindings,
            matched_rule_bindings,
        };
    }
};

export function expand(self: MacroRulesMacroExpander, cx: ExtCtxt, sp: Span, input: TokenStream) {
    return expand_macro(cx, sp, self.span, self.node_id, self.name, self.transparency, input, self.rules);
}

function expand_macro(cx: ExtCtxt, sp: Span, def_span: Span, node_id: NodeId, name: Ident, transparency: Transparency, arg: TokenStream, rules: Vec<MacroRule>): ParserAnyMacro {
    let psess = cx.sess.psess;
    let try_success_result = try_match_macro(psess, arg, rules, new NoopTracker());
    if (typeof try_success_result === "number") throw SyntaxError("no matching rule for "+name.name);
    let { i: rule_index, named_matches } = try_success_result;
    let rule = rules.at(rule_index);
    if (!(rule instanceof MacroRule) || rule.tag !== "Func") throw Error("try_match_macro returned non-func rule");
    let { lhs, rhs: tree } = rule;
    if (tree.tag !== "Delimited") throw Error("malformed macro rhs");
    let { dspan: rhs_span, delimited: rhs } = tree;
    let arm_span = delim_span(rhs_span);
    let id = cx.current_expansion.id;
    let { transcribe } = cx;
    let tts = transcribe(psess, named_matches, rhs, rhs_span, transparency, id);
    let is_local = is_defined_in_current_crate(node_id);
    if (is_local) {
        cx.resolver.record_macro_rule_usage(node_id, rule_index);
    }
    return ParserAnyMacro.from_tts(cx, tts, sp, arm_span, is_local, name, rules, lhs);
}

function is_defined_in_current_crate(node_id: NodeId): boolean {
    return node_id !== DUMMY_NODE_ID;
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
        rules.push(new MacroRule("Func", lhs, lhs_span, rhs));
        if (p.check(exp.Eof)) break;
        if (!p.eat(exp_sep)) return dummy_syn_ext();
    }
    if (!rules.length) {
        let guar = sess.dcx().span_err(span, "macros must contain at least one rule");
        return dummy_syn_ext(guar);
    }
    let transparency = Transparency.fallback(macro_rules);
    let expander: MacroRulesMacroExpander = { name: ident, span, node_id, transparency, rules, macro_rules };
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
        if (tt.tag === "Token" && tt.token.kind instanceof Triple && tt.token.kind.tag === token.DocComment) continue;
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

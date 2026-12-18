import { ast, NodeId, Features, exp, Parser, Session, Edition, Ident, Span, MatcherLoc, RulePart, parse_one_tt, mbe, token, Vec, Locs, span as delim_span, check_emission, dummy_syn_ext, rustc_parse, macro_parser } from "../../../../src/rules";

export type MacroRule = { tag: "Func", lhs: Locs<MatcherLoc>, lhs_span: Span, rhs: mbe.TokenTree };

export interface MacroRulesMacroExpander {
    node_id: NodeId,
    name: Ident,
    span: Span,
    rules: Vec<MacroRule>,
    macro_rules: boolean,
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
        let lhs = macro_parser.compute_locs(delimited.tts);
        rules.push({tag: "Func", lhs, lhs_span, rhs});
        if (p.check(exp.Eof)) break;
        if (!p.eat(exp_sep)) return dummy_syn_ext();
    }
    if (!rules.length) {
        let guar = new SyntaxError("macros must contain at least one rule");
        return dummy_syn_ext(guar);
    }
    let expander: MacroRulesMacroExpander = { name: ident, span, node_id, rules, macro_rules };
    return expander;
}

function check_no_eof(sess: Session, p: Parser, msg: string): SyntaxError | null {
    if (p.check(exp.Eof)) {
        let err_sp = Span.shrink_to_hi(p.token.span);
        let guar = new SyntaxError("macro definition ended unexpectedly"+" at "+err_sp.hi+" ("+msg+")");
        return guar;
    }
    return null;
}

function check_rhs(sess: Session, rhs: mbe.TokenTree) {
    if (rhs.tag !== "Delimited") return new SyntaxError("macro rhs must be delimited");
    return null;
}

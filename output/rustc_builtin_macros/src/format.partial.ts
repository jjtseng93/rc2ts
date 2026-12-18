import { TokenStream, Expr, FormatArgumentKind, FormatArguments, token, PResult, exp, Span, ExtCtxt, Box, bool, looks, tag, string_literal, invalid } from "../../../src/format";

export interface MacroInput {
    fmtstr: Box<Expr>,
    args: FormatArguments,
    is_direct_literal: bool,
}

export function parse_args(ecx: ExtCtxt, sp: Span, tts: TokenStream): PResult<MacroInput> {
    let p = ecx.new_parser_from_tts(tts);
    if (tag(p.token.kind) === token.Eof) invalid("FormatRequiresString");
    let fmtstr = string_literal(p.token.kind) ? p.parse_literal_maybe_minus() : p.parse_expr();
    let args = FormatArguments.new();
    let first = true;
    while (tag(p.token.kind) !== token.Eof) {
        if (!p.eat(exp.Comma)) {
            if (first) p.clear_expected_token_types();
            p.expect(exp.Comma);
        }
        first = false;
        if (p.token.kind === token.Eof) break;
        let ident = p.token.ident()?.id;
        if (ident && p.look_ahead(1, looks(token.Eq))) {
            p.bump();
            p.expect(exp.Eq);
            let expr = p.parse_expr();
            if (args.by_name(ident.name)) invalid("FormatDuplicateArg");
            args.add({ original_span: Span.to(ident.span, expr.span), kind: FormatArgumentKind.Named(ident), expr });
        } else {
            let expr = p.parse_expr();
            if (args.named_args().length) invalid("PositionalAfterNamed");
            args.add({ original_span: expr.span, kind: FormatArgumentKind.Normal, expr });
        }
    }
    let is_direct_literal = fmtstr.kind.tag === "Lit";
    return { fmtstr, args, is_direct_literal };
}

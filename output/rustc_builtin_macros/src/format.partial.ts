import { TokenStream, Expr, FormatArgumentKind, FormatArguments, token, PResult, exp, Span, ExtCtxt, Box, bool, looks, tag, string_literal, invalid, FormatArgs, FormatArgsPiece, ErrorGuaranteed, Symbol, ExprToSpannedString, expr_to_spanned_string, parse, Vec, ExpandResult, Result, Ok, String, format, diagnostics, from_inner, InnerSpan, as_str, report_missing_placeholders, ExprKind, MacEager, MacroExpanderResult } from "../../../src/format";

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

export function make_format_args(
    ecx: ExtCtxt,
    input: MacroInput,
    append_newline: bool,
    macro_span: Span,
): ExpandResult<Result<FormatArgs, ErrorGuaranteed>, void> {
    let unexpanded_fmt_span = input.fmtstr.span;
    let { fmtstr: efmt, args, is_direct_literal } = input;
    let { symbol: fmt_str, span: fmt_span, style: fmt_style, uncooked_symbol: uncooked_fmt_str }: ExprToSpannedString = (() => {
        let mac = expr_to_spanned_string(ecx, efmt, "format argument must be a string literal");
        let fmt = mac;
        if (append_newline) {
            fmt.symbol = Symbol.intern(format("{}\n", fmt.symbol));
        }
        return fmt;
    })();
    let str_style = fmt_style === null ? null : Number(fmt_style);
    fmt_str = as_str(fmt_str);
    let fmt_snippet = null;
    let parser = parse.Parser.new(fmt_str, str_style, fmt_snippet, append_newline, parse.ParseMode.Format);
    let pieces: Vec<parse.Piece> = [];
    for (let piece; (piece = parser.next());) {
        if (parser.errors.length) break;
        pieces.push(piece);
    }
    let is_source_literal = parser.is_source_literal;
    if (parser.errors.length) {
        let err = parser.errors[0];
        let sp = is_source_literal ? from_inner(fmt_span, InnerSpan.new(err.span.start, err.span.end)) : fmt_span;
        let e = diagnostics.InvalidFormatString({
            span: sp, note_: null, label_: null, sugg_: null,
            desc: err.description, label1: err.label,
        });
        if (err.note) e.note_ = diagnostics.InvalidFormatStringNote({note: err.note});
        throw diagnostics.error(e);
    }
    let used = Array<bool>(args.explicit_args().length).fill(false);
    let template: Vec<FormatArgsPiece> = [];
    let unfinished_literal = String.new();
    for (let piece of pieces) {
        let s = piece.data;
        unfinished_literal.push_str(s);
    }
    if (!unfinished_literal.is_empty()) {
        template.push(FormatArgsPiece.Literal(Symbol.intern(unfinished_literal)));
    }
    let unused = [];
    for (let i = 0; i < used.length; i++) {
        if (used[i]) continue;
        let named = args.explicit_args()[i].kind.tag === "Named";
        unused.push({span: args.explicit_args()[i].expr.span, named});
    }
    let has_unused = unused.length !== 0;
    if (has_unused) report_missing_placeholders(unused, macro_span);
    return ExpandResult.Ready(Ok({
        span: fmt_span,
        template,
        arguments: args,
        uncooked_fmt_str,
        is_source_literal,
    }));
}

function expand_format_args_impl(ecx: ExtCtxt, sp: Span, tts: TokenStream, nl: bool): MacroExpanderResult {
    sp = ecx.with_def_site_ctxt(sp);
    let input = parse_args(ecx, sp, tts);
    let mac = make_format_args(ecx, input, nl, sp);
    let format_args = mac;
    return ExpandResult.Ready(MacEager.expr(ecx.expr(sp, ExprKind.FormatArgs(Box.new(format_args)))));
}

export function expand_format_args(ecx: ExtCtxt, sp: Span, tts: TokenStream): MacroExpanderResult {
    return expand_format_args_impl(ecx, sp, tts, false);
}

export function expand_format_args_nl(ecx: ExtCtxt, sp: Span, tts: TokenStream): MacroExpanderResult {
    return expand_format_args_impl(ecx, sp, tts, true);
}

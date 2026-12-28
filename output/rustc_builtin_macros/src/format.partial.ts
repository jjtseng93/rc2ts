import { TokenStream, Expr, FormatArgumentKind, FormatArguments, FormatArgPosition, FormatArgPositionKind, FormatTrait, FormatCount, FormatAlignment, FormatSign, FormatDebugHex, Range, usize, Option, Ident, indexOk, Err, indices, dedup, token, PResult, exp, Span, ExtCtxt, Box, bool, looks, tag, string_literal, invalid, FormatArgs, FormatArgsPiece, ErrorGuaranteed, Symbol, ExprToSpannedString, expr_to_spanned_string, parse, Vec, ExpandResult, Result, Ok, String, format, diagnostics, from_inner, InnerSpan, as_str, ExprKind, MacEager, MacroExpanderResult } from "../../../src/format";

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

let traits: Map<string, FormatTrait>;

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
    let to_span = (inner_span: Range<usize>) => is_source_literal
        ? from_inner(fmt_span, InnerSpan.new(inner_span.start, inner_span.end)) : null;
    let used = new Set<usize>();
    let invalid_refs: Vec<usize> = [];
    type ArgRef = usize | string;
    let lookup_arg = (arg: ArgRef, span: Option<Span>, kind: FormatArgPositionKind): FormatArgPosition => {
        let index;
        if (typeof arg === "number") {
            if (args.by_index(arg)) {
                used.add(arg);
                index = indexOk(arg);
            } else {
                invalid_refs.push(arg);
                index = Err(arg);
            }
        } else {
            let name = Symbol.intern(arg);
            let found = args.by_name(name);
            if (found) {
                if (found[0] < args.explicit_args().length) used.add(found[0]);
                index = indexOk(found[0]);
            } else {
                let original_span = span ?? fmt_span;
                let ident = Ident.new(name, original_span);
                if (!is_direct_literal) invalid("FormatNoArgNamed " + name);
                let expr = ecx.expr_ident(original_span, ident);
                index = indexOk(args.add({ original_span, kind: FormatArgumentKind.Captured(ident), expr }));
            }
        }
        return { index, kind, span };
    };
    let template: Vec<FormatArgsPiece> = [];
    let unfinished_literal = String.new();
    let placeholder_index = 0;
    for (let piece of pieces) {
        if (typeof piece.data === "string") {
            unfinished_literal.push_str(piece.data);
            continue;
        }
        let { position, position_span, format } = piece.data;
        if (!unfinished_literal.is_empty()) {
            template.push(FormatArgsPiece.Literal(Symbol.intern(unfinished_literal)));
            unfinished_literal.clear();
        }
        let place = parser.arg_places[placeholder_index];
        let span = place ? to_span(place) : null;
        placeholder_index += 1;
        let pos = to_span(position_span);
        let argument;
        switch (position.data[0]) {
            case "ArgumentImplicitlyIs": argument = lookup_arg(position.data[1], pos, FormatArgPositionKind.Implicit); break;
            case "ArgumentIs": argument = lookup_arg(position.data[1], pos, FormatArgPositionKind.Number); break;
            case "ArgumentNamed": argument = lookup_arg(position.data[1], pos, FormatArgPositionKind.Named); break;
        }
        let alignment = format.align === parse.Alignment.AlignLeft ? FormatAlignment.Left
            : format.align === parse.Alignment.AlignRight ? FormatAlignment.Right
            : format.align === parse.Alignment.AlignCenter ? FormatAlignment.Center : null;
        let format_trait = (traits ??= new Map([
            ["", FormatTrait.Display],
            ["?", FormatTrait.Debug],
            ["e", FormatTrait.LowerExp],
            ["E", FormatTrait.UpperExp],
            ["o", FormatTrait.Octal],
            ["p", FormatTrait.Pointer],
            ["b", FormatTrait.Binary],
            ["x", FormatTrait.LowerHex],
            ["X", FormatTrait.UpperHex],
        ])).get(format.ty) ?? invalid_placeholder_type_error(ecx, format.ty, format.ty_span, fmt_span);
        let precision = format.precision === "CountImplied" ? null : format.precision[0] === "CountIs" ? FormatCount.Literal(format.precision[1]) : invalid("unsupported precision");
        let width = format.width === "CountImplied" ? null : format.width[0] === "CountIs" ? FormatCount.Literal(format.width[1]) : invalid("unsupported width");
        template.push(FormatArgsPiece.Placeholder({
            argument, span, format_trait,
            format_options: {
                fill: format.fill, alignment,
                sign: format.sign === null ? null : format.sign === parse.Sign.Plus ? FormatSign.Plus : FormatSign.Minus,
                alternate: format.alternate, zero_pad: format.zero_pad,
                debug_hex: format.debug_hex === null ? null : format.debug_hex === parse.DebugHex.Lower ? FormatDebugHex.Lower : FormatDebugHex.Upper,
                precision, width,
            },
        }));
    }
    if (!unfinished_literal.is_empty()) {
        template.push(FormatArgsPiece.Literal(Symbol.intern(unfinished_literal)));
    }
    if (invalid_refs.length) report_invalid_references(ecx, invalid_refs, template, fmt_span, args, parser);
    let unused = [];
    for (let i = 0; i < args.explicit_args().length; i++) {
        if (used.has(i)) continue;
        let named = args.explicit_args()[i].kind.tag === "Named";
        unused.push({span: args.explicit_args()[i].expr.span, named});
    }
    let has_unused = unused.length !== 0;
    if (has_unused) {
        let foreign_fmt_str = append_newline && fmt_str.endsWith("\n") ? fmt_str.slice(0, -1) : fmt_str;
        report_missing_placeholders(ecx, unused, used, args, pieces, invalid_refs, str_style, foreign_fmt_str,
            uncooked_fmt_str[1], fmt_span, macro_span, is_source_literal);
    }
    return ExpandResult.Ready(Ok({
        span: fmt_span,
        template,
        arguments: args,
        uncooked_fmt_str,
        is_source_literal,
    }));
}

function invalid_placeholder_type_error(ecx: ExtCtxt, ty: string, ty_span: Option<Range<usize>>, fmt_span: Span): never {
    let sp = ty_span && from_inner(fmt_span, InnerSpan.new(ty_span.start, ty_span.end));
    let suggs = sp ? [
        ["", "Display"],
        ["?", "Debug"],
        ["e", "LowerExp"],
        ["E", "UpperExp"],
        ["o", "Octal"],
        ["p", "Pointer"],
        ["b", "Binary"],
        ["x", "LowerHex"],
        ["X", "UpperHex"],
    ].map(([fmt, trait_name]) => diagnostics.FormatUnknownTraitSugg({ span: sp, fmt, trait_name })) : [];
    throw diagnostics.FormatUnknownTrait({ span: sp ?? fmt_span, ty, suggs });
}

function report_missing_placeholders(
    ecx: ExtCtxt, unused: Vec<{span: Span, named: bool}>, used: Set<usize>, args: FormatArguments,
    pieces: Vec<parse.Piece>, invalid_refs: Vec<usize>, str_style: Option<usize>, fmt_str: string,
    uncooked_fmt_str: string, fmt_span: Span, macro_call: Span, is_source_literal: bool,
): never {
    let diag;
    if (unused.length === 1) {
        let { span, named } = unused[0];
        diag = ecx.dcx().create_err(diagnostics.FormatUnusedArg({ span, macro_call, named }));
    } else {
        let unused_labels = unused.map(({span, named}) => diagnostics.FormatUnusedArg({ span, named, macro_call }));
        let unused_spans = unused.map(({span}) => span);
        diag = ecx.dcx().create_err(diagnostics.FormatUnusedArgs({ fmt: fmt_span, unused: unused_spans, unused_labels, macro_call }));
    }
    throw diag;
}

function report_invalid_references(ecx: ExtCtxt, invalid_refs: Vec<usize>, template: Vec<FormatArgsPiece>, fmt_span: Span, args: FormatArguments, parser: parse.Parser): never {
    let n = args.explicit_args().length;
    let num_args_desc = n === 0 ? "no arguments were given" : n === 1 ? "there is 1 argument" : "there are " + n + " arguments";
    let indexes = indices(invalid_refs);
    indexes.sort();
    indexes = dedup(indexes);
    let span = fmt_span;
    let arg_list = (indexes.length === 1 ? "argument " : "arguments ") + indexes.join(", ");
    let e = ecx.dcx().struct_span_err(span, `invalid reference to positional ${arg_list} (${num_args_desc})`);
    e.note("positional arguments are zero-based");
    throw e.emit_err();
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

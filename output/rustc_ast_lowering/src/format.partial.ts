import { Cow, LanguageItem, hir, DesugaringKind, Span, Symbol, Base, FormatArgs, FormatArgsPiece, bool, String, Vec, as_str, outer_expn_data } from "../../../src/lower-format";

const LangItem = { FormatArguments: new LanguageItem("format_arguments", "Struct") };
const symbols = { empty: "", from_str: "from_str", from_str_nonconst: "from_str_nonconst" };

export class LoweringContext<hir> extends Base<hir> {
    lower_format_args(sp: Span, fmt: FormatArgs): hir.ExprKind<hir> {
        let self = this;
        let allow_const = fmt.arguments.all_args().length === 0;
        fmt = Cow.Borrowed(fmt);
        sp = self.mark_span_with_reason(
            DesugaringKind.FormatLiteral({ is_source_literal_for_diagnostics_only: fmt.is_source_literal }),
            sp, outer_expn_data(sp).allow_internal_unstable,
        );
        return expand_format_args(self, sp, fmt, allow_const);
    }
}

function expand_format_args<hir>(
    ctx: LoweringContext<hir>,
    macsp: Span,
    fmt: FormatArgs,
    allow_const: bool,
): hir.ExprKind<hir> {
    macsp = ctx.lower_span(macsp);
    let incomplete_lit = String.new();
    let bytecode = Vec.new();
    let template = !fmt.template.length ? [FormatArgsPiece.Literal(symbols.empty)] : fmt.template;
    for (let i = 0; i < template.length; i++) {
        let piece = template[i];
        if (piece.tag !== "Literal") throw SyntaxError();
        let sym = piece.text;
        if (template[i + 1]?.tag === "Literal") {
            incomplete_lit.push_str(as_str(sym));
            continue;
        }
        let s = as_str(sym);
        if (!incomplete_lit.is_empty()) {
            incomplete_lit.push_str(as_str(sym));
            s = incomplete_lit.value;
        }
        if (i + 1 === template.length && !bytecode.length) {
            let from_str = ctx.arena.alloc(ctx.expr_lang_item_type_relative(
                macsp, LangItem.FormatArguments, allow_const ? symbols.from_str : symbols.from_str_nonconst,
            ));
            sym = incomplete_lit.is_empty() ? sym : Symbol.intern(s);
            let arg = ctx.expr_str(fmt.span, sym);
            let args = ctx.arena.alloc_from_iter([arg]);
            return hir.ExprKind.Call(from_str, args);
        }
    }
    throw SyntaxError();
}

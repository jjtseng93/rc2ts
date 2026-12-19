import { Cow, LanguageItem, hir, DesugaringKind, Span, Symbol, Base, FormatArgs, FormatArgsPiece, bool, String, Vec, as_str, outer_expn_data, ByteSymbol, FxIndexMap, FormatTrait, FormatAlignment, FormatSign, FormatDebugHex, FormatCount, None, u16, usize, unwrap_or, as_bytes, floor_char_boundary } from "../../../src/lower-format";

const LangItem = { FormatArguments: new LanguageItem("format_arguments", "Struct") };
const symbols = { empty: "", from_str: "from_str", from_str_nonconst: "from_str_nonconst", new: "new" };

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

const ArgumentType = { Format: (ty: FormatTrait) => ty, Usize: -1 as const };

function make_count(count: FormatCount, argmap: FxIndexMap): [bool, u16] {
    if (count.tag === "Literal") return [false, count.text];
    let arg = count.data;
    return [true, argmap.insert_full(unwrap_or(arg.index, usize.MAX), ArgumentType.Usize, arg.span)];
}

function expand_format_args<hir>(
    ctx: LoweringContext<hir>,
    macsp: Span,
    fmt: FormatArgs,
    allow_const: bool,
): hir.ExprKind<hir> {
    macsp = ctx.lower_span(macsp);
    let argmap = FxIndexMap.default();
    let incomplete_lit = String.new();
    let implicit_arg_index = 0;
    let bytecode = Vec.new();
    let template = !fmt.template.length ? [FormatArgsPiece.Literal(symbols.empty)] : fmt.template;
    for (let i = 0; i < template.length; i++) {
        let piece = template[i];
        if (piece.tag === "Literal") {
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
            let bytes = as_bytes(s);
            while (bytes.length) {
                let len = floor_char_boundary(bytes, 0xffff);
                if (len < 0x80) {
                    bytecode.push(len);
                } else {
                    bytecode.push(0x80);
                    bytecode.extend_from_slice(len, 2);
                }
                bytecode.extend(bytes, len);
                bytes = bytes.subarray(len);
            }
            incomplete_lit.clear();
        } else {
            let p = piece.placeholder;
            let i = bytecode.length;
            let opcode = 0xC0;
            bytecode.push(opcode);
            let position = argmap.insert_full(unwrap_or(p.argument.index, usize.MAX), ArgumentType.Format(p.format_trait), p.span);
            let o = p.format_options;
            let align = o.alignment === FormatAlignment.Left ? 0
                : o.alignment === FormatAlignment.Right ? 1
                : o.alignment === FormatAlignment.Center ? 2 : 3;
            let default_flags = 0x6000_0020;
            let flags = (o.fill ?? " ").codePointAt(0)!
                    | Number(o.sign === FormatSign.Plus) << 21
                    | Number(o.sign === FormatSign.Minus) << 22
                    | Number(o.alternate) << 23
                    | Number(o.zero_pad) << 24
                    | Number(o.debug_hex === FormatDebugHex.Lower) << 25
                    | Number(o.debug_hex === FormatDebugHex.Upper) << 26
                    | Number(o.width !== None) << 27
                    | Number(o.precision !== None) << 28
                    | align << 29;
            if (flags !== default_flags) {
                opcode |= 1;
                bytecode.extend_from_slice(flags, 4);
                    if (o.width !== None) {
                        let [indirect, val] = make_count(o.width, argmap);
                        if (indirect || val !== 0) {
                            opcode |= 1 << 1 | Number(indirect) << 4;
                            bytecode.extend_from_slice(val, 2);
                        }
                    }
                    if (o.precision !== None) {
                        let [indirect, val] = make_count(o.precision, argmap);
                        if (indirect || val !== 0) {
                            opcode |= 1 << 2 | Number(indirect) << 5;
                            bytecode.extend_from_slice(val, 2);
                        }
                    }
            }
            if (implicit_arg_index !== position) {
                opcode |= 1 << 3;
                bytecode.extend_from_slice(position, 2);
            }
            bytecode.set(i, opcode);
            implicit_arg_index = position + 1;
        }
    }
    if (!incomplete_lit.is_empty()) throw Error();
    bytecode.push(0);
    if (argmap.length > 0xffff) throw SyntaxError("too many format arguments");
    let arguments_ = fmt.arguments.all_args();
    let elements = ctx.arena.alloc_from_iter(arguments_.map(arg => {
        let arg_expr = ctx.lower_expr(arg.expr);
        return arg_expr;
    }));
    let args_tuple = ctx.arena.alloc(ctx.expr(macsp, hir.ExprKind.Tup(elements)));
    let template_expr = ctx.expr_byte_str(macsp, ByteSymbol.intern(bytecode, argmap));
    let new_ = ctx.arena.alloc(ctx.expr_lang_item_type_relative(
        macsp, LangItem.FormatArguments, symbols.new,
    ));
    let new_args = ctx.arena.alloc_from_iter([template_expr, args_tuple]);
    let call = ctx.expr_call(macsp, new_, new_args);
    return call.kind;
}

import { match_range, hir, ast, ty, HirId, Span, Symbol, Integer, Ty, str, map, LateContext, OVERFLOWING_LITERALS, i8, i16, i32, i64, i128, u8, u16, u32, u64, u128, SingleS, DoubleS, IeeeFloat, Semantics, Scalar, assert, bool, Some, None, Option } from "../../../../src/lint";

export function int_ty_range(int_ty: ty.IntTy): readonly [i128, i128] {
    return match_range(int_ty, [
        ty.IntTy.Isize, [i64.MIN.into(), i64.MAX.into()],
        ty.IntTy.I8, [i8.MIN.into(), i8.MAX.into()],
        ty.IntTy.I16, [i16.MIN.into(), i16.MAX.into()],
        ty.IntTy.I32, [i32.MIN.into(), i32.MAX.into()],
        ty.IntTy.I64, [i64.MIN.into(), i64.MAX.into()],
        ty.IntTy.I128, [i128.MIN, i128.MAX],
    ]);
}

export function uint_ty_range(uint_ty: ty.UintTy): readonly [u128, u128] {
    let max = match_range(uint_ty, [
        ty.UintTy.Usize, u64.MAX.into(),
        ty.UintTy.U8, u8.MAX.into(),
        ty.UintTy.U16, u16.MAX.into(),
        ty.UintTy.U32, u32.MAX.into(),
        ty.UintTy.U64, u64.MAX.into(),
        ty.UintTy.U128, u128.MAX,
    ]);
    return [0n, max];
}

function get_type_suggestion(t: Ty, val: u128, negative: bool): Option<str> {
    if (t.is_uint(ty.UintTy.Usize) || t.is_int(ty.IntTy.Isize)) return None;
    if (t.tag === "Uint") return Some(Integer.fit_unsigned(val).uint_ty_str());
    if (t.tag === "Int") {
        let signed = map(literal_to_i128(val, negative), Integer.fit_signed);
        if (negative) {
            return map(signed, Integer.int_ty_str);
        } else {
            let unsigned = Integer.fit_unsigned(val);
            if (signed !== None) {
                if (unsigned.size() < signed.size()) {
                    return unsigned.uint_ty_str();
                } else {
                    return signed.int_ty_str();
                }
            } else {
                return unsigned.uint_ty_str();
            }
        }
    }
    return None;
}

function literal_to_i128(val: u128, negative: bool): Option<i128> {
    val = BigInt(val);
    if (negative) {
        return val <= i128.MAX + 1n ? -val : None;
    } else {
        return val <= BigInt(i128.MAX) ? val : None;
    }
}

function lint_int_literal(cx: LateContext, hir_id: HirId, span: Span, lit: hir.Lit, t: ty.IntTy, v: u128, surrounding_negation: Option<Span>) {
    let int_type = ty.IntTyImpl.normalize(t, cx.sess().target.pointer_width);
    let [min, max] = int_ty_range(int_type);
    v = BigInt(v);
    max = BigInt(max);
    let negative = surrounding_negation !== None;
    if ((negative && v > max + 1n) || (!negative && v > max)) {
        span = surrounding_negation ?? span;
        let lit = negative ? "-" + String(v) : String(v);
        let help = get_type_suggestion(cx.typeck_results().node_type(hir_id), v, negative);
        cx.emit_span_lint(
            OVERFLOWING_LITERALS, span, { ty: ty.IntTyImpl.name_str(t), lit, min, max, help },
        );
    }
}

function lint_uint_literal(cx: LateContext, hir_id: HirId, span: Span, lit: hir.Lit, t: ty.UintTy) {
    let uint_type = ty.UintTyImpl.normalize(t, cx.sess().target.pointer_width);
    let [min, max] = uint_ty_range(uint_type);
    if (!(lit.node instanceof Scalar) || lit.node.tag !== ast.LitKind.Int) throw TypeError();
    let lit_val: u128 = BigInt(lit.node.first);
    min = BigInt(min);
    max = BigInt(max);
    if (lit_val < min || lit_val > max) {
        cx.emit_span_lint(
            OVERFLOWING_LITERALS, span,
            { ty: ty.UintTyImpl.name_str(t), lit: String(lit_val), min, max },
        );
    }
}

function float_is_infinite<S extends Semantics>(v: Symbol, semantics: S): Option<bool> {
    let x: IeeeFloat<S> = IeeeFloat.parse(v, semantics);
    return Some(x.is_infinite());
}

export function lint_literal(cx: LateContext, hir_id: HirId, span: Span, lit: hir.Lit, surrounding_negation: Option<Span>) {
    let kind = cx.typeck_results().node_type(hir_id);
    let t = kind.value;
    if (!(lit.node instanceof Scalar)) throw TypeError();
    switch (kind.tag) {
        case "Int": {
            if (lit.node.tag !== ast.LitKind.Int) throw TypeError();
            let v = lit.node.first;
            lint_int_literal(cx, hir_id, span, lit, t, v, surrounding_negation);
            break;
        }
        case "Uint": {
            assert(surrounding_negation === None);
            lint_uint_literal(cx, hir_id, span, lit, t);
            break;
        }
        case "Float": {
            if (lit.node.tag !== ast.LitKind.Float) throw TypeError();
            let v = lit.node.first;
            let is_infinite;
            switch (t) {
                case ty.FloatTy.F32: is_infinite = float_is_infinite(v, SingleS); break;
                case ty.FloatTy.F64: is_infinite = float_is_infinite(v, DoubleS); break;
            }
            if (is_infinite === Some(true)) {
                cx.emit_span_lint(
                    OVERFLOWING_LITERALS, span, { ty: ty.FloatTyImpl.name_str(t), lit: String(v) },
                );
            }
            break;
        }
    }
}

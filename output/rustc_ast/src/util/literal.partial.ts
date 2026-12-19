import { unescape_str, Span, Symbol, LitKind, MetaItemLit, ast, token, Result, LitError, Ok, Err, String, as_str, u8, bool, u32, u128, Option, kw, sym } from "../../../../src/literal";

export function escape_string_symbol(symbol: Symbol): Symbol {
    let s = as_str(symbol);
    function requires_escape(b: u8): bool {
        if (b === 92 || b === 39 || b === 34) return true;
        if (0x20 <= b && b <= 0x7e) return false;
        return true;
    }
    let position = s.as_bytes().iter().position(requires_escape);
    if (position === -1) return symbol;
    let { prefix, suffix } = s.split_at(position);
    let escaped = String.with_capacity(s.len() + 1);
    escaped.push_str(prefix);
    escaped.extend(suffix.escape_default());
    return Symbol.intern(escaped);
}

export function from_token_lit(lit: token.Lit): Result<LitKind, LitError> {
    let { kind, symbol, suffix } = lit;
    if (suffix !== null && !token.may_have_suffix(kind)) {
        return Err(LitError.InvalidSuffix(token.descr(kind), suffix));
    }
    if (kind === token.Bool) {
        if (symbol !== kw.True && symbol !== kw.False) throw SyntaxError("boolean literal");
        return Ok(LitKind.Bool(symbol === kw.True));
    }
    if (kind === token.Integer) return integer_lit(symbol, suffix);
    if (kind === token.Float) return float_lit(symbol, suffix);
    if (kind === token.Str) {
        let s = as_str(symbol);
        if (s.contains('\\')) {
            let buf = String.with_capacity(s.len());
            unescape_str(s, (_, res) => {
                if (res.ok) buf.push(res.value);
                else if (res.error.is_fatal()) throw SyntaxError("failed to unescape string literal");
            });
            symbol = Symbol.intern(buf);
        }
        return Ok(LitKind.Str(symbol, ast.StrStyle.Cooked));
    }
    if (token.is_raw(kind)) {
        let n = kind.value;
        return Ok(LitKind.Str(symbol, ast.StrStyle.Raw(n)));
    }
    throw SyntaxError();
}

export const MetaItem = {
    from_token_lit(token_lit: token.Lit, span: Span): Result<MetaItemLit, LitError> {
        return Ok({
            symbol: token_lit.symbol,
            suffix: token_lit.suffix,
            kind: from_token_lit(token_lit),
            span,
        });
    }
};

function strip_underscores(symbol: Symbol): Symbol {
    let s = symbol;
    if (s.includes('_')) return Symbol.intern(s.replaceAll('_', ''));
    return symbol;
}

let floats: Map<string, ast.FloatTy>;
function filtered_float_lit(symbol: Symbol, suffix: Option<Symbol>, base: u32): Result<LitKind, LitError> {
    if (base !== 10) return Err(LitError.NonDecimalFloat(base));
    if (suffix === null) return Ok(LitKind.Float(symbol, ast.LitFloatType.Unsuffixed));
    let ty = (floats ??= new Map([
        [sym.f16, ast.FloatTy.F16],
        [sym.f32, ast.FloatTy.F32],
        [sym.f64, ast.FloatTy.F64],
        [sym.f128, ast.FloatTy.F128],
    ])).get(suffix);
    if (ty === undefined) return Err(LitError.InvalidFloatSuffix(suffix));
    return Ok(LitKind.Float(symbol, ast.LitFloatType.Suffixed(ty)));
}

function float_lit(symbol: Symbol, suffix: Option<Symbol>): Result<LitKind, LitError> {
    return filtered_float_lit(strip_underscores(symbol), suffix, 10);
}

let integers: Map<string, string>;
function integer_lit(orig_symbol: Symbol, suffix: Option<Symbol>): Result<LitKind, LitError> {
    let symbol = strip_underscores(orig_symbol);
    let s = symbol;
    let base = s.startsWith("0x") ? 16 : s.startsWith("0o") ? 8 : s.startsWith("0b") ? 2 : 10;
    let ty: ast.LitIntType = ast.LitIntType.Unsuffixed;
    if (suffix !== null) {
        let suf = suffix;
        let integer = (integers ??= new Map([
            [sym.isize, ast.LitIntType.Signed(ast.IntTy.Isize)],
            [sym.i8, ast.LitIntType.Signed(ast.IntTy.I8)],
            [sym.i16, ast.LitIntType.Signed(ast.IntTy.I16)],
            [sym.i32, ast.LitIntType.Signed(ast.IntTy.I32)],
            [sym.i64, ast.LitIntType.Signed(ast.IntTy.I64)],
            [sym.i128, ast.LitIntType.Signed(ast.IntTy.I128)],
            [sym.usize, ast.LitIntType.Unsigned(ast.UintTy.Usize)],
            [sym.u8, ast.LitIntType.Unsigned(ast.UintTy.U8)],
            [sym.u16, ast.LitIntType.Unsigned(ast.UintTy.U16)],
            [sym.u32, ast.LitIntType.Unsigned(ast.UintTy.U32)],
            [sym.u64, ast.LitIntType.Unsigned(ast.UintTy.U64)],
            [sym.u128, ast.LitIntType.Unsigned(ast.UintTy.U128)],
        ])).get(suf);
        if (integer !== undefined) ty = integer;
        else if (suf.startsWith('f')) return filtered_float_lit(symbol, suffix, base);
        else return Err(LitError.InvalidIntSuffix(orig_symbol, suf));
    }
    s = s.slice(base !== 10 ? 2 : 0);
    let i = u128.from_str_radix(s, base);
    return i === null ? Err(LitError.IntTooLarge(base)) : Ok(LitKind.Int(i, ty));
}

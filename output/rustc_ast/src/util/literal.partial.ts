import { unescape_str, Span, Symbol, LitKind, MetaItemLit, ast, token, Result, LitError, Ok, Err, String, as_str, u8, bool } from "../../../../src/literal";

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

import { Diag, ErrorGuaranteed, ExpandResult, ExtCtxt, Span, Symbol, ast, Result, Ok, Box, bool, str } from "../../../src/builtin";

export type ExprToSpannedStringResult = Result<ExprToSpannedString, UnexpectedExprKind>;

export type ExprToSpannedString = {
    symbol: Symbol,
    style: ast.StrStyle,
    span: Span,
    uncooked_symbol: [ast.token.LitKind, Symbol],
}

export type UnexpectedExprKind = Result<[Diag, bool], ErrorGuaranteed>;

export function expr_to_spanned_string(
    cx: ExtCtxt,
    expr: Box<ast.Expr>,
    err_msg: str,
): ExpandResult<ExprToSpannedStringResult, void> {
    if (expr.kind.tag !== "Lit") throw SyntaxError(err_msg);
    let token_lit = expr.kind.lit;
    let lit = ast.LitKind.from_token_lit(token_lit);
    if (lit.tag !== "Str") throw SyntaxError(err_msg);
    let { first: s, second: style } = lit;
    return ExpandResult.Ready(Ok<ExprToSpannedString>({
        symbol: s,
        style,
        span: expr.span,
        uncooked_symbol: [token_lit.kind, token_lit.symbol],
    }));
}

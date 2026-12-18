import { AttrVec, BlockCheckMode, Label, Option, BlockParser, DUMMY_NODE_ID, Expr, ExprKind, MacCall, token, Lit, literal, UnOp, PResult, Span, ThinVec, Parser as Base, PathStyle, exp, Box, Ok, unsupported, parseElement } from "../../../../src/expr";

export interface Parser extends BlockParser {}
export class Parser extends Base {
    parse_expr(): PResult<Box<Expr>> {
        this.current_closure = null;
        return this.parse_expr_dot_or_call([]);
    }
    parse_expr_paren_seq(): PResult<ThinVec<Box<Expr>>> {
        let [r] = this.parse_paren_comma_seq(parseElement("Expr"));
        return r;
    }
    parse_expr_dot_or_call(attrs: AttrVec): PResult<Box<Expr>> {
        let base = this.parse_expr_bottom();
        let span = base.span;
        return this.parse_expr_dot_or_call_with(attrs, base, span);
    }
    parse_expr_dot_or_call_with(attrs: AttrVec, expr: Box<Expr>, lo: Span): PResult<Box<Expr>> {
        if (attrs.length) unsupported();
        while (this.token.kind === token.OpenParen) {
            expr = this.parse_expr_fn_call(lo, expr);
        }
        return Ok(expr);
    }
    parse_expr_fn_call(lo: Span, fun: Box<Expr>): Box<Expr> {
        let self = this;
        let args = self.parse_expr_paren_seq();
        return self.mk_expr(Span.to(lo, self.prev_token.span), self.mk_call(fun, args));
    }
    parse_expr_bottom(): PResult<Box<Expr>> {
        let self = this;
        let lo = self.token.span;
        if (literal(self.token.kind)) return self.parse_expr_lit();
        if (self.check(exp.OpenBrace)) {
            return self.parse_expr_block(null, lo, BlockCheckMode.Default);
        }
        if (self.check_path()) {
            return self.parse_expr_path_start();
        }
        return unsupported();
    }
    parse_expr_path_start(): PResult<Box<Expr>> {
        let self = this;
        let qself = null;
        let path = self.parse_path(PathStyle.Expr);
        let span, kind;
        if (self.eat(exp.Bang)) {
            let lo = path.span;
            let mac = new MacCall(path, self.parse_delim_args());
            span = Span.to(lo, self.prev_token.span);
            kind = ExprKind.MacCall(mac);
        } else {
            span = path.span;
            kind = ExprKind.Path(qself, path);
        }
        let expr = self.mk_expr(span, kind);
        return expr;
    }
    parse_expr_lit(): PResult<Box<Expr>> {
        let self = this;
        let lo = self.token.span;
        let { token_lit } = self.parse_opt_token_lit() ?? unsupported();
        let expr = self.mk_expr(Span.to(lo, self.prev_token.span), ExprKind.Lit(token_lit));
        return expr;
    }
    parse_token_lit(): PResult<{ token_lit: Lit, span: Span }> {
        return this.parse_opt_token_lit() ?? unsupported();
    }
    eat_token_lit(): Option<Lit> {
        let token_lit = literal(this.token.kind);
        if (token_lit) this.bump();
        return token_lit;
    }
    parse_opt_token_lit(): Option<{ token_lit: Lit, span: Span }> {
        let span = this.token.span;
        let token_lit = this.eat_token_lit();
        return token_lit ? { token_lit, span } : null;
    }
    parse_literal_maybe_minus(): PResult<Box<Expr>> {
        let self = this;
        let lo = self.token.span;
        let minus_present = self.eat(exp.Minus);
        let { token_lit, span } = self.parse_token_lit();
        let expr = self.mk_expr(span, ExprKind.Lit(token_lit));
        if (minus_present) {
            return Ok(self.mk_expr(Span.to(lo, self.prev_token.span), self.mk_unary(UnOp.Neg, expr)));
        }
        return Ok(expr);
    }
    parse_expr_block(opt_label: Option<Label>, lo: Span, blk_mode: BlockCheckMode): PResult<Box<Expr>> {
        let { attrs, block: blk } = this.parse_block_common(lo, blk_mode, null);
        return Ok(this.mk_expr_with_attrs(blk.span, ExprKind.Block(blk, opt_label), attrs));
    }
    mk_unary(unop: UnOp, expr: Box<Expr>): ExprKind {
        return ExprKind.Unary(unop, expr);
    }
    mk_call(f: Box<Expr>, args: ThinVec<Box<Expr>>): ExprKind {
        return ExprKind.Call(f, args);
    }
    mk_expr_with_attrs(span: Span, kind: ExprKind, attrs: AttrVec): Box<Expr> {
        return Box.new({ kind, span, attrs, id: DUMMY_NODE_ID, tokens: null });
    }
    mk_expr(span: Span, kind: ExprKind): Box<Expr> {
        return this.mk_expr_with_attrs(span, kind, []);
    }
    mk_unit_expr(span: Span): Box<Expr> {
        return this.mk_expr(span, ExprKind.Tup([]));
    }
}

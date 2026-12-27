import { AttrVec, BlockCheckMode, Label, Option, BlockParser, DUMMY_NODE_ID, Expr, ExprKind, MacCall, token, Lit, LitKind, kw, literal, TokenType, Trailing, SeqSep, AssocOp, Fixity, Bound, ExprPrecedence, Spanned, respan, BinOp, AssignOp, bin_is_comparison, tag, Unary, UnOp, PResult, Span, ThinVec, Parser as Base, PathStyle, exp, Box, Ok, unsupported, parseElement, control } from "../../../../src/expr";

export interface Parser extends BlockParser {}
export class Parser extends Base {
    parse_expr(): PResult<Box<Expr>> {
        this.current_closure = null;
        return this.parse_expr_assoc(Bound.Unbounded);
    }
    parse_expr_in_let(): PResult<Box<Expr>> {
        this.current_closure = null;
        return this.parse_expr_assoc(Bound.Unbounded);
    }
    parse_expr_paren_seq(): PResult<ThinVec<Box<Expr>>> {
        let [r] = this.parse_paren_comma_seq(parseElement("Expr"));
        return r;
    }
    parse_expr_assoc(min_prec: Bound<ExprPrecedence>): PResult<Box<Expr>> {
        let self = this;
        let { attrs } = self.parse_outer_attributes();
        return self.parse_expr_assoc_after_attrs(min_prec, attrs).expr;
    }
    parse_expr_assoc_after_attrs(min_prec: Bound<ExprPrecedence>, attrs: AttrVec): {expr: Expr, parsed_something: boolean} {
        let self = this;
        let lhs = self.parse_expr_prefix(attrs);
        return self.parse_expr_assoc_rest(min_prec, false, lhs);
    }
    parse_expr_assoc_rest(min_prec: Bound<ExprPrecedence>, starts_stmt: boolean, lhs: Box<Expr>): {expr: Expr, parsed_something: boolean} {
        let self = this;
        let parsed_something = false;
        self.expected_token_types.insert(TokenType.Operator);
        for (;;) {
            let op = self.check_assoc_op();
            if (!op) break;
            let lhs_span = self.interpolated_or_expr_span(lhs);
            let prec = Number(op.node.precedence());
            if (min_prec && (min_prec.excluded ? prec <= min_prec.value : prec < min_prec.value)) break;
            parsed_something = true;
            self.bump();
            if (op.node.is_comparison() && lhs.kind.tag === "Binary" && "node" in lhs.kind.one && bin_is_comparison(lhs.kind.one.node))
                throw SyntaxError("comparison operators cannot be chained at byte " + op.span.lo);
            let next_prec = op.node.fixity() === Fixity.Right ? Bound.Included(prec) : Bound.Excluded(prec);
            let finish_parsing_bin_op = (parser: Parser) => {
                let rhs = parser.parse_expr_assoc(next_prec);
                let span = parser.mk_expr_sp(lhs, lhs_span, op.span, rhs.span);
                return { rhs, span };
            };
            if (op.node.bin_op !== null) {
                let ast_op = op.node.bin_op;
                let { rhs, span } = finish_parsing_bin_op(self);
                lhs = self.mk_expr(span, self.mk_binary(respan(op.span, ast_op), lhs, rhs));
            } else if (op.node.aop !== null) {
                let aop = op.node.aop;
                let { rhs, span } = finish_parsing_bin_op(self);
                lhs = self.mk_expr(span, self.mk_assign_op(respan(op.span, aop), lhs, rhs));
            } else {
                let { rhs, span } = finish_parsing_bin_op(self);
                lhs = self.mk_expr(span, ExprKind.Assign(lhs, rhs, op.span));
            }
        }
        return { expr: lhs, parsed_something };
    }
    check_assoc_op(): Option<Spanned<AssocOp>> {
        let self = this;
        let op = AssocOp.from_token(self.token);
        return op ? respan(self.token.span, op) : null;
    }
    parse_expr_prefix(attrs: AttrVec): PResult<Box<Expr>> {
        let self = this;
        let lo = self.token.span;
        let op: UnOp;
        if (self.token.kind === token.Bang) op = UnOp.Not;
        else if (self.token.kind === token.Minus) op = UnOp.Neg;
        else return self.parse_expr_dot_or_call(attrs);
        let { span: hi, kind } = self.parse_expr_unary(lo, op);
        return self.mk_expr_with_attrs(Span.to(lo, hi), kind, attrs);
    }
    parse_expr_prefix_common(lo: Span): {span: Span, expr: Expr} {
        let self = this;
        let { attrs } = self.parse_outer_attributes();
        let expr = self.parse_expr_prefix(attrs);
        let span = self.interpolated_or_expr_span(expr);
        return { span: Span.to(lo, span), expr };
    }
    parse_expr_unary(lo: Span, op: UnOp): {span: Span, kind: ExprKind} {
        let self = this;
        self.bump();
        let { span, expr } = self.parse_expr_prefix_common(lo);
        return new Unary(span, self.mk_unary(op, expr));
    }
    interpolated_or_expr_span(expr: Expr): Span {
        let self = this;
        let kind = tag(self.prev_token.kind);
        if (kind === token.NtIdent || kind === token.NtLifetime) return self.prev_token.span;
        return expr.span;
    }
    parse_expr_tuple_parens(): PResult<Box<Expr>> {
        let self = this;
        let lo = self.token.span;
        self.expect(exp.OpenParen);
        let [es, trailing_comma] = self.parse_seq_to_end(exp.CloseParen, SeqSep.trailing_allowed(exp.Comma), parseElement("Expr"));
        let kind = es.length === 1 && trailing_comma === Trailing.No ? ExprKind.Paren(es[0]) : ExprKind.Tup(es);
        let expr = self.mk_expr(Span.to(lo, self.prev_token.span), kind);
        return expr;
    }
    mk_expr_sp(lhs: Box<Expr>, lhs_span: Span, op_span: Span, rhs_span: Span): Span {
        let self = this;
        return Span.to(Span.to(lhs_span, op_span), rhs_span);
    }
    parse_expr_dot_or_call(attrs: AttrVec): PResult<Box<Expr>> {
        let self = this;
        let base = self.parse_expr_bottom();
        let span = self.interpolated_or_expr_span(base);
        return self.parse_expr_dot_or_call_with(attrs, base, span);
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
        if (self.check(exp.OpenParen)) return self.parse_expr_tuple_parens();
        if (self.eat_keyword(exp.If)) return control.parse_expr_if(self, lo);
        if (self.eat_keyword(exp.While)) return control.parse_expr_while(self, lo);
        if (self.eat_keyword(exp.Loop)) return control.parse_expr_loop(self, lo);
        if (self.eat_keyword(exp.Match)) return control.parse_expr_match(self, lo);
        if (self.eat_keyword(exp.Return)) return control.parse_expr_return(self, lo);
        if (self.eat_keyword(exp.Continue)) return control.parse_expr_continue(self, lo);
        if (self.eat_keyword(exp.Break)) return control.parse_expr_break(self, lo);
        if (self.check(exp.OpenBrace)) {
            return self.parse_expr_block(null, lo, BlockCheckMode.Default);
        }
        if (self.check_path()) {
            return self.parse_expr_path_start();
        }
        return self.parse_expr_lit();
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
        let self = this;
        let name = self.token.non_raw_ident()?.name;
        if (name === kw.True || name === kw.False) {
            self.bump();
            return Lit.new(LitKind.Bool, name, null);
        }
        let token_lit = literal(self.token.kind);
        if (token_lit) self.bump();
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
    mk_binary(binop: BinOp, lhs: Box<Expr>, rhs: Box<Expr>): ExprKind {
        return ExprKind.Binary(binop, lhs, rhs);
    }
    mk_assign_op(assign_op: AssignOp, lhs: Box<Expr>, rhs: Box<Expr>): ExprKind {
        return ExprKind.AssignOp(assign_op, lhs, rhs);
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

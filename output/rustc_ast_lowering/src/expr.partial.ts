import { hir, $hir, ast, Span, Symbol, ByteSymbol, LangItem, Res, Ident, None, Expr, FormatArgs, ParamMode, AllowReturnTypeNotation, ImplTraitContext, ImplTraitPosition, LitKind, token, UnOp, BinOp, AssignOp, respan } from "../../../src/lowering";

import { LoweringContext as Base } from "./block.partial";

export abstract class LoweringContext<hir> extends Base<hir> {
    abstract lower_format_args(sp: Span, fmt: FormatArgs): hir.ExprKind<hir>;

    lower_exprs(exprs: Expr[]): $hir<[hir.Expr<hir>]> {
        let self = this;
        if (!Array.isArray(exprs)) throw TypeError();
        return self.arena.alloc_from_iter(exprs.map(x => self.lower_expr_mut(x)));
    }

    lower_expr(e: Expr): $hir<hir.Expr<hir>> {
        let self = this;
        return self.arena.alloc(self.lower_expr_mut(e));
    }

    lower_expr_mut(e: Expr): hir.Expr<hir> {
        let self = this;
        if (!(e instanceof ast.Expr)) throw TypeError();
        let span = self.lower_span(e.span);
        if (e.attrs.length) throw SyntaxError();
        if (e.kind.tag === "Paren") {
            let ex = self.lower_expr_mut(e.kind.inner);
            if (Span.contains(e.span, ex.span)) {
                ex.span = self.lower_span(Span.with_ctxt(e.span, Span.ctxt(ex.span)));
            }
            return ex;
        }
        let expr_hir_id = self.lower_node_id(e.id);
        let kind;
        switch (e.kind.tag) {
            case "Call": {
                let f = self.lower_expr(e.kind.fun);
                kind = hir.ExprKind.Call(f, self.lower_exprs(e.kind.args));
                break;
            }
            case "Tup":
                kind = hir.ExprKind.Tup(self.lower_exprs(e.kind.args));
                break;
            case "Binary": {
                let binop = self.lower_binop(e.kind.one);
                let lhs = self.lower_expr(e.kind.two);
                let rhs = self.lower_expr(e.kind.three);
                kind = hir.ExprKind.Binary(binop, lhs, rhs);
                break;
            }
            case "Unary": {
                let op = self.lower_unop(e.kind.op);
                let ohs = self.lower_expr(e.kind.operand);
                kind = hir.ExprKind.Unary(op, ohs);
                break;
            }
            case "Lit":
                kind = hir.ExprKind.Lit(self.lower_lit(e.kind.lit, e.span));
                break;
            case "Block": {
                let blk = e.kind.first;
                let block_hir_id = self.lower_node_id(blk.id);
                let opt_label = e.kind.second;
                if (opt_label) throw SyntaxError();
                let hir_block = self.arena.alloc(self.lower_block_noalloc(block_hir_id, blk, opt_label !== None));
                kind = hir.ExprKind.Block(hir_block, opt_label);
                break;
            }
            case "Assign":
                kind = self.lower_expr_assign(e.kind.two, e.kind.three, e.kind.eq, e.span);
                break;
            case "AssignOp":
                kind = hir.ExprKind.AssignOp(
                    self.lower_assign_op(e.kind.one),
                    self.lower_expr(e.kind.two),
                    self.lower_expr(e.kind.three),
                );
                break;
            case "Path": {
                let qpath = self.lower_qpath(
                    e.id, e.kind.first, e.kind.second, ParamMode.Optional, AllowReturnTypeNotation.No,
                    ImplTraitContext.Disallowed(ImplTraitPosition.Path), None,
                );
                kind = hir.ExprKind.Path(qpath);
                break;
            }
            case "FormatArgs":
                kind = self.lower_format_args(e.span, e.kind.fmt);
                break;
            default: throw SyntaxError();
        }
        return { hir_id: expr_hir_id, kind, span };
    }

    lower_lit(token_lit: token.Lit, span: Span): hir.Lit {
        let self = this;
        let lit_kind = LitKind.from_token_lit(token_lit);
        return respan(self.lower_span(span), lit_kind);
    }

    lower_unop(u: UnOp): hir.UnOp {
        let self = this;
        return u;
    }

    lower_binop(b: BinOp): BinOp {
        let self = this;
        return { node: b.node, span: self.lower_span(b.span) };
    }

    lower_assign_op(a: AssignOp): AssignOp {
        let self = this;
        return { node: a.node, span: self.lower_span(a.span) };
    }

    lower_expr_assign(lhs: Expr, rhs: Expr, eq_sign_span: Span, whole_span: Span): hir.ExprKind<hir> {
        let self = this;
        return hir.ExprKind.Assign(self.lower_expr(lhs), self.lower_expr(rhs), self.lower_span(eq_sign_span));
    }

    expr_unit(sp: Span): $hir<hir.Expr<hir>> {
        let self = this;
        return self.arena.alloc(self.expr(sp, hir.ExprKind.Tup([])));
    }

    expr_str(sp: Span, value: Symbol): hir.Expr<hir> {
        let self = this;
        let lit = { span: self.lower_span(sp), node: ast.LitKind.Str(value, ast.StrStyle.Cooked) };
        return self.expr(sp, hir.ExprKind.Lit(lit));
    }

    expr_byte_str(sp: Span, value: ByteSymbol): hir.Expr<hir> {
        let self = this;
        let lit = { span: self.lower_span(sp), node: ast.LitKind.ByteStr(value, ast.StrStyle.Cooked) };
        return self.expr(sp, hir.ExprKind.Lit(lit));
    }

    expr_call_mut(span: Span, e: $hir<hir.Expr<hir>>, args: $hir<[hir.Expr<hir>]>): hir.Expr<hir> {
        let self = this;
        return self.expr(span, hir.ExprKind.Call(e, args));
    }

    expr_call(span: Span, e: $hir<hir.Expr<hir>>, args: $hir<[hir.Expr<hir>]>): $hir<hir.Expr<hir>> {
        let self = this;
        return self.arena.alloc(self.expr_call_mut(span, e, args));
    }

    expr_call_lang_item_fn_mut(span: Span, lang_item: LangItem, args: $hir<[hir.Expr<hir>]>): hir.Expr<hir> {
        let self = this;
        let path = self.arena.alloc(self.expr_lang_item_path(span, lang_item));
        return self.expr_call_mut(span, path, args);
    }

    expr_call_lang_item_fn(span: Span, lang_item: LangItem, args: $hir<[hir.Expr<hir>]>): $hir<hir.Expr<hir>> {
        let self = this;
        return self.arena.alloc(self.expr_call_lang_item_fn_mut(span, lang_item, args));
    }

    expr_lang_item_path(span: Span, lang_item: LangItem): hir.Expr<hir> {
        let self = this;
        let qpath = self.make_lang_item_qpath(lang_item, self.lower_span(span), None);
        return self.expr(span, hir.ExprKind.Path(qpath));
    }

    expr_lang_item_type_relative(span: Span, lang_item: LangItem, name: Symbol): hir.Expr<hir> {
        let self = this;
        let qpath = self.make_lang_item_qpath(lang_item, self.lower_span(span), None);
        let path = hir.ExprKind.Path(hir.QPath.TypeRelative(self.arena.alloc(self.ty(span, hir.TyKind.Path(qpath))), self.arena.alloc(hir.PathSegment.new(Ident.new(name, self.lower_span(span)), self.next_id(), Res.Err))));
        return self.expr(span, path);
    }

    expr_block(b: $hir<hir.Block<hir>>): hir.Expr<hir> {
        let self = this;
        return self.expr(b.span, hir.ExprKind.Block(b, None));
    }

    block_expr_block(expr: $hir<hir.Expr<hir>>): $hir<hir.Expr<hir>> {
        let self = this;
        let b = self.block_expr(expr);
        return self.arena.alloc(self.expr_block(b));
    }

    expr(span: Span, kind: hir.ExprKind<hir>): hir.Expr<hir> {
        let self = this;
        let hir_id = self.next_id();
        return { hir_id, kind, span: self.lower_span(span) };
    }

    expr_field(ident: Ident, expr: $hir<hir.Expr<hir>>, span: Span): hir.ExprField<hir> {
        let self = this;
        return { hir_id: self.next_id(), ident, span: self.lower_span(span), expr, is_shorthand: false };
    }

}

import { hir, $hir, ast, Span, Symbol, LangItem, Res, Ident, None } from "../../../src/lowering";

import { LoweringContext as Base } from "./lib.partial";

export class LoweringContext<hir> extends Base<hir> {
    expr_unit(sp: Span): $hir<hir.Expr<hir>> {
        let self = this;
        return self.arena.alloc(self.expr(sp, hir.ExprKind.Tup([])));
    }

    expr_str(sp: Span, value: Symbol): hir.Expr<hir> {
        let self = this;
        let lit = { span: self.lower_span(sp), node: ast.LitKind.Str(value, ast.StrStyle.Cooked) };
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

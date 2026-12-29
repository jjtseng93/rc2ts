import { ast, token, bool, AttrVec, BlockCheckMode, Path, UnOp, Ident, Span, Symbol, kw, ThinVec, thin_vec, Base, Box, None } from "../../../src/build";

export class ExtCtxt extends Base {
    public path_ident(span: Span, id: Ident): Path {
        let segments = thin_vec(ast.PathSegment.from_ident(id.with_span_pos(span)));
        return new Path(span, segments);
    }

    public path_name(span: Span, name: Symbol): Path {
        return Path.from_ident(Ident.new(name, span));
    }

    public stmt_expr(expr: Box<ast.Expr>): ast.Stmt {
        return new ast.Stmt(ast.DUMMY_NODE_ID, ast.StmtKind.Expr(expr), expr.span);
    }

    public stmt_local(local: Box<ast.Local>, span: Span): ast.Stmt {
        return new ast.Stmt(ast.DUMMY_NODE_ID, ast.StmtKind.Let(local), span);
    }

    public stmt_item(sp: Span, item: Box<ast.Item>): ast.Stmt {
        return new ast.Stmt(ast.DUMMY_NODE_ID, ast.StmtKind.Item(item), sp);
    }

    public block_expr(expr: Box<ast.Expr>): Box<ast.Block> {
        let self = this;
        return self.block(expr.span, thin_vec(new ast.Stmt(ast.DUMMY_NODE_ID, ast.StmtKind.Expr(expr), expr.span)));
    }

    public block(span: Span, stmts: ThinVec<ast.Stmt>): Box<ast.Block> {
        return Box.new({ stmts, id: ast.DUMMY_NODE_ID, rules: BlockCheckMode.Default, span });
    }

    public expr(span: Span, kind: ast.ExprKind): Box<ast.Expr> {
        return Box.new(new ast.Expr(ast.DUMMY_NODE_ID, kind, span, AttrVec.new(), None));
    }

    public expr_path(path: Path): Box<ast.Expr> {
        let self = this;
        return self.expr(path.span, ast.ExprKind.Path(None, path));
    }

    public expr_ident(span: Span, id: Ident): Box<ast.Expr> {
        let self = this;
        return self.expr_path(self.path_ident(span, id));
    }

    public expr_self(span: Span): Box<ast.Expr> {
        let self = this;
        return self.expr_ident(span, Ident.new(kw.SelfLower, span));
    }

    public expr_name(span: Span, name: Symbol): Box<ast.Expr> {
        let self = this;
        return self.expr_ident(span, Ident.new(name, span));
    }

    public expr_macro_call(span: Span, call: Box<ast.MacCall>): Box<ast.Expr> {
        let self = this;
        return self.expr(span, ast.ExprKind.MacCall(call));
    }

    public expr_deref(sp: Span, e: Box<ast.Expr>): Box<ast.Expr> {
        let self = this;
        return self.expr(sp, ast.ExprKind.Unary(UnOp.Deref, e));
    }

    public expr_paren(sp: Span, e: Box<ast.Expr>): Box<ast.Expr> {
        let self = this;
        return self.expr(sp, ast.ExprKind.Paren(e));
    }

    public expr_method_call(span: Span, expr: Box<ast.Expr>, ident: Ident, args: ThinVec<Box<ast.Expr>>): Box<ast.Expr> {
        let self = this;
        let seg = ast.PathSegment.from_ident(ident);
        return self.expr(span, ast.ExprKind.MethodCall(Box.new({ seg, receiver: expr, args, span })));
    }

    public expr_call(span: Span, expr: Box<ast.Expr>, args: ThinVec<Box<ast.Expr>>): Box<ast.Expr> {
        let self = this;
        return self.expr(span, ast.ExprKind.Call(expr, args));
    }

    public expr_call_ident(span: Span, id: Ident, args: ThinVec<Box<ast.Expr>>): Box<ast.Expr> {
        let self = this;
        return self.expr(span, ast.ExprKind.Call(self.expr_ident(span, id), args));
    }

    public expr_call_global(sp: Span, fn_path: Path, args: ThinVec<Box<ast.Expr>>): Box<ast.Expr> {
        let self = this;
        let pathexpr = self.expr_path(fn_path);
        return self.expr_call(sp, pathexpr, args);
    }

    public expr_block(b: Box<ast.Block>): Box<ast.Expr> {
        let self = this;
        return self.expr(b.span, ast.ExprKind.Block(b, None));
    }

    public expr_array(sp: Span, exprs: ThinVec<Box<ast.Expr>>): Box<ast.Expr> {
        let self = this;
        return self.expr(sp, ast.ExprKind.Array(exprs));
    }

    public expr_tuple(sp: Span, exprs: ThinVec<Box<ast.Expr>>): Box<ast.Expr> {
        let self = this;
        return self.expr(sp, ast.ExprKind.Tup(exprs));
    }

    public expr_bool(span: Span, value: bool): Box<ast.Expr> {
        let self = this;
        let lit = token.Lit.new(token.Bool, value ? kw.True : kw.False, None);
        return self.expr(span, ast.ExprKind.Lit(lit));
    }

}

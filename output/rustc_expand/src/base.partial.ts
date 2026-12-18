import { TokenStream, NodeId, DiagCtxtHandle, MACRO_ARGUMENTS, Parser, Session, ParseSess, LocalExpnId, SourceMap, Span, SmallVec, ast, Option, Box, Some, None, bool } from "../../../src/expand-base";

function make_stmts_default(expr: Option<Box<ast.Expr>>): Option<SmallVec<[ast.Stmt, 1]>> {
    return expr ? [new ast.Stmt(ast.DUMMY_NODE_ID, ast.StmtKind.Expr(expr), expr.span)] : None;
}

type Self = MacResult;
export class MacResult {
    make_expr(this: Box<Self>): Option<Box<ast.Expr>> { return None }
    make_items(this: Box<Self>): Option<SmallVec<[Box<ast.Item>, 1]>> { return None }
    make_impl_items(this: Box<Self>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> { return None }
    make_trait_impl_items(this: Box<Self>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> { return None }
    make_trait_items(this: Box<Self>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> { return None }
    make_foreign_items(this: Box<Self>): Option<SmallVec<[Box<ast.ForeignItem>, 1]>> { return None }
    make_pat(this: Box<Self>): Option<Box<ast.Pat>> { return None }
    make_stmts(this: Box<Self>): Option<SmallVec<[ast.Stmt, 1]>> { return make_stmts_default(this.make_expr()) }
    make_ty(this: Box<Self>): Option<Box<ast.Ty>> { return None }
    make_arms(this: Box<Self>): Option<SmallVec<[ast.Arm, 1]>> { return None }
    make_expr_fields(this: Box<Self>): Option<SmallVec<[ast.ExprField, 1]>> { return None }
    make_pat_fields(this: Box<Self>): Option<SmallVec<[ast.PatField, 1]>> { return None }
    make_generic_params(this: Box<Self>): Option<SmallVec<[ast.GenericParam, 1]>> { return None }
    make_params(this: Box<Self>): Option<SmallVec<[ast.Param, 1]>> { return None }
    make_field_defs(this: Box<Self>): Option<SmallVec<[ast.FieldDef, 1]>> { return None }
    make_variants(this: Box<Self>): Option<SmallVec<[ast.Variant, 1]>> { return None }
    make_where_predicates(this: Box<Self>): Option<SmallVec<[ast.WherePredicate, 1]>> { return None }
    make_crate(this: Box<Self>): Option<ast.Crate> { throw Error() }
}

export class MacEager extends MacResult {
    public expr: Option<Box<ast.Expr>> = None;
    public items: Option<SmallVec<[Box<ast.Item>, 1]>> = None;
    public ty: Option<Box<ast.Ty>> = None;
    static expr(v: Box<ast.Expr>): Box<MacResult> {
        let value = new MacEager();
        value.expr = Some(v);
        return Box.new(value);
    }
    static items(v: SmallVec<[Box<ast.Item>, 1]>): Box<MacResult> {
        let value = new MacEager();
        value.items = Some(v);
        return Box.new(value);
    }
    static ty(v: Box<ast.Ty>): Box<MacResult> {
        let value = new MacEager();
        value.ty = Some(v);
        return Box.new(value);
    }
    make_expr(): Option<Box<ast.Expr>> { return this.expr; }
    make_items(): Option<SmallVec<[Box<ast.Item>, 1]>> { return this.items; }
    make_ty(): Option<Box<ast.Ty>> { return this.ty; }
}

export interface ExpansionData {
    id: LocalExpnId,
    lint_node_id: NodeId,
    is_trailing_mac: bool,
}

export class ExtCtxt {
    constructor(readonly sess: Session, readonly current_expansion: ExpansionData) {}
    public dcx(): DiagCtxtHandle {
        return this.sess.dcx();
    }
    public new_parser_from_tts(stream: TokenStream): Parser {
        return Parser.new(this.sess.psess, stream, MACRO_ARGUMENTS);
    }
    public source_map(): SourceMap {
        return this.sess.psess.source_map();
    }
    public psess(): ParseSess {
        return this.sess.psess;
    }
    public with_def_site_ctxt(span: Span): Span {
        return Span.with_def_site_ctxt(span, this.current_expansion.id);
    }
}

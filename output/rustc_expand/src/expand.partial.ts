import { token, PResult, AllowConstBlockItems, AttemptLocalParseRecovery, ForceCollect, Parser, SmallVec, ast, Box, Option, Some, None, Variant, frag, list, Span } from "../../../src/fragment-runtime";

export const AstFragment = {
    OptExpr: frag<Option<Box<ast.Expr>>>()("OptExpr"),
    MethodReceiverExpr: frag<Box<ast.Expr>>()("MethodReceiverExpr"),
    Expr: frag<Box<ast.Expr>>()("Expr"),
    Ty: frag<Box<ast.Ty>>()("Ty"),
    Stmts: list<SmallVec<ast.Stmt>>()("Stmts"),
    Items: frag<SmallVec<Box<ast.Item>>>()("Items"),
    Crate: frag<ast.Crate>()("Crate"),
};
export type AstFragment = Variant<typeof AstFragment>;

export enum AstFragmentKind {
    OptExpr,
    MethodReceiverExpr,
    Expr,
    Ty,
    Stmts,
    Items,
    Crate,
}

export function name(self: AstFragmentKind) {
    switch (self) {
        case AstFragmentKind.OptExpr: return "expression";
        case AstFragmentKind.MethodReceiverExpr: return "expression";
        case AstFragmentKind.Expr: return "expression";
        case AstFragmentKind.Ty: return "type";
        case AstFragmentKind.Stmts: return "statement";
        case AstFragmentKind.Items: return "item";
        case AstFragmentKind.Crate: return "crate";
    }
}

export function parse_ast_fragment(this_: Parser, kind: AstFragmentKind): PResult<AstFragment> {
    switch (kind) {
        case AstFragmentKind.Items: {
            let items: SmallVec<ast.Item> = [];
            for (;;) {
                let item = this_.parse_item(ForceCollect.No, AllowConstBlockItems.Yes);
                if (item === None) break;
                items.push(item);
            }
            return AstFragment.Items(items);
        }
        case AstFragmentKind.Stmts: {
            let stmts: SmallVec<ast.Stmt> = [];
            while (this_.token.kind !== token.Eof && this_.token.kind !== token.CloseBrace) {
                stmts.push(this_.parse_full_stmt(AttemptLocalParseRecovery.Yes));
            }
            return AstFragment.Stmts(stmts);
        }
        case AstFragmentKind.Expr: return AstFragment.Expr(this_.parse_expr());
        case AstFragmentKind.MethodReceiverExpr: return AstFragment.MethodReceiverExpr(this_.parse_expr());
        case AstFragmentKind.OptExpr: {
            if (this_.token.kind !== token.Eof) return AstFragment.OptExpr(Some(this_.parse_expr()));
            return AstFragment.OptExpr(None);
        }
        case AstFragmentKind.Ty: return AstFragment.Ty(this_.parse_ty());
        case AstFragmentKind.Crate: return AstFragment.Crate(this_.parse_crate_mod());
    }
}

export function ensure_complete_parse(parser: Parser, macro_path: ast.Path, kind_name: string, span: Span) {
    if (parser.token.kind !== token.Eof) throw SyntaxError("incomplete "+kind_name);
}

export interface ExpansionConfig {
    trace_mac: boolean,
}

export const ExpansionConfig = {
    default(): ExpansionConfig {
        return { trace_mac: false }
    }
}

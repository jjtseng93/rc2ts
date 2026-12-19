import { TokenKind as token, Delimiter } from "../../../rustc_ast/src/token.partial";
import { Path, AttrVec, Block, BlockCheckMode, Expr, ExprKind, Local, LocalKind, Ty, MacCall, MacCallStmt, MacStmtStyle, Stmt, StmtKind } from "../../../rustc_ast/src/ast.partial";
import { DUMMY_NODE_ID, Span, ThinVec, Box, Option, PResult, Ok, matches, unsupported, requiresSemi, diagnostics } from "../../../../src/ast";
import { PathStyle } from "./path.partial";
import { Parser as Base, PatternLocation, RecoverComma } from "./pat.partial";
import { Bound } from "../../../../src/expr";
import { ForceCollect } from "./mod.partial";
import { AttemptLocalParseRecovery } from "./diagnostics.partial";
import { exp } from "./token_type.partial";

export interface Parser { parse_ty(): Ty }
export class Parser extends Base {
    public parse_stmt_without_recovery(capture_semi: boolean, force_collect: ForceCollect, force_full_expr: boolean): PResult<Stmt> {
        let self = this;
        if (self.capture_cfg || force_collect === ForceCollect.Yes) unsupported();
        self.current_closure = null;
        let { attrs } = self.parse_outer_attributes();
        let lo = self.token.span;
        if (self.eat_keyword(exp.Let)) {
            let local = self.parse_local(null, attrs);
            return self.mk_stmt(Span.to(lo, self.prev_token.span), StmtKind.Let(local));
        }
        if (self.check_path() && !self.token.is_qpath_start()) {
            return self.parse_stmt_path_start(lo, attrs);
        }
        if (self.eat(exp.Semi)) {
            self.error_outer_attrs(attrs);
            return self.mk_stmt(lo, StmtKind.Empty);
        }
        if (self.token.kind === token.CloseBrace) {
            self.error_outer_attrs(attrs);
        }
        let e = self.parse_expr();
        return self.mk_stmt(Span.to(lo, e.span), StmtKind.Expr(e));
    }
    parse_stmt_path_start(lo: Span, attrs: AttrVec): PResult<Stmt> {
        let self = this;
        let stmt = (() => {
            let path = self.parse_path(PathStyle.Expr);
            if (self.eat(exp.Bang)) {
                let stmt_mac = self.parse_stmt_mac(lo, attrs, path);
                return Ok(stmt_mac);
            }
            let hi = self.prev_token.span;
            let expr = self.mk_expr(Span.to(lo, hi), ExprKind.Path(null, path));
            expr = self.parse_expr_dot_or_call_with(attrs, expr, lo);
            expr = self.parse_expr_assoc_rest(Bound.Unbounded, true, expr).expr;
            return Ok(self.mk_stmt(Span.to(lo, self.prev_token.span), StmtKind.Expr(expr)));
        })();
        return Ok(stmt);
    }
    error_outer_attrs(attrs: AttrVec): PResult<void> {
        let self = this;
        if (!attrs.length) return;
        let last = attrs[attrs.length - 1];
        if (!last || !("span" in last)) unsupported();
        self.psess.emit_err(diagnostics.DocCommentDoesNotDocumentAnything({ span: last.span, missing_comma: null }));
    }
    parse_stmt_mac(lo: Span, attrs: AttrVec, path: Path): PResult<Stmt> {
        let self = this;
        let args = self.parse_delim_args();
        let hi = self.prev_token.span;
        let style = args.delim === Delimiter.Brace ? MacStmtStyle.Braces : MacStmtStyle.NoBraces;
        let mac = Box.new(new MacCall(path, args));
        let kind = (style === MacStmtStyle.Braces && !matches(self.token.kind, token.Dot, token.Question)) || matches(self.token.kind, token.Semi, token.Eof)
        ? StmtKind.MacCall(Box.new<MacCallStmt>({ mac, style, attrs, tokens: null })) : unsupported();
        return Ok(self.mk_stmt(Span.to(lo, hi), kind));
    }
    parse_local(super_: Option<Span>, attrs: AttrVec): PResult<Box<Local>> {
        let self = this;
        let lo = super_ ?? self.prev_token.span;
        let { pat, colon } = self.parse_pat_before_ty(null, RecoverComma.Yes, PatternLocation.LetBinding);
        let ty = null, colon_sp = null;
        if (colon) {
            colon_sp = self.prev_token.span;
            ty = self.parse_ty();
        }
        let init = self.parse_initializer(false);
        let kind = init === null ? LocalKind.Decl : LocalKind.Init(init);
        let hi = self.token.kind === token.Semi ? self.token.span : self.prev_token.span;
        return Ok(Box.new<Local>({ super_, ty, pat, kind, id: DUMMY_NODE_ID, span: Span.to(lo, hi), colon_sp, attrs, tokens: null }));
    }
    parse_initializer(eq_optional: boolean): PResult<Option<Box<Expr>>> {
        let self = this;
        let eq_consumed = self.eat(exp.Eq);
        return Ok(eq_consumed || eq_optional ? self.parse_expr_in_let() : null);
    }
    public parse_block(): PResult<Box<Block>> {
        let self = this;
        let { attrs, block } = self.parse_inner_attrs_and_block(null);
        if (attrs.length) {
            let last = attrs[attrs.length - 1];
            self.psess.error_on_forbidden_inner_attr(last.span);
        }
        return Ok(block);
    }
    public parse_inner_attrs_and_block(loop_header: Option<Span>): PResult<{ attrs: AttrVec, block: Box<Block> }> {
        let self = this;
        return self.parse_block_common(self.token.span, BlockCheckMode.Default, loop_header);
    }
    public parse_block_common(lo: Span, blk_mode: BlockCheckMode, loop_header: Option<Span>): PResult<{ attrs: AttrVec, block: Box<Block> }> {
        let self = this;
        if (!self.eat(exp.OpenBrace)) {
            throw SyntaxError("expected opening brace");
        }
        let attrs = self.parse_inner_attributes();
        let tail = self.parse_block_tail(lo, blk_mode, AttemptLocalParseRecovery.Yes);
        return Ok({ attrs, block: tail });
    }
    public parse_block_tail(lo: Span, s: BlockCheckMode, recover: AttemptLocalParseRecovery): PResult<Box<Block>> {
        let self = this;
        let stmts:ThinVec<Stmt> = [];
        while (!self.eat(exp.CloseBrace)) {
            if (self.token.kind === token.Eof) {
                break;
            }
            let stmt = self.parse_full_stmt(recover);
            stmts.push(stmt);
        }
        return Ok(self.mk_block(stmts, s, Span.to(lo, self.prev_token.span)));
    }
    public parse_full_stmt(recover: AttemptLocalParseRecovery): PResult<Stmt> {
        let self = this;
        let stmt = self.parse_stmt_without_recovery(true, ForceCollect.No, false);
        if (stmt.kind.tag === "Expr" && requiresSemi(stmt.kind.expr) && self.token.kind !== token.Eof && !matches(self.token.kind, token.Semi, token.CloseBrace)) unsupported();
        let eat_semi = true;
        let add_semi_to_stmt = false;
        if (stmt.kind.tag === "Let") {
            self.expect(exp.Semi);
            eat_semi = false;
        }
        if (stmt.kind.tag === "Empty" || stmt.kind.tag === "Item" || stmt.kind.tag === "Semi") eat_semi = false;
        if (add_semi_to_stmt || (eat_semi && self.eat(exp.Semi))) {
            stmt = stmt.add_trailing_semicolon();
        }
        stmt.span = Span.to(stmt.span, self.prev_token.span);
        return Ok(stmt);
    }
    public mk_block(stmts: ThinVec<Stmt>, rules: BlockCheckMode, span: Span): Box<Block> {
        return Box.new<Block>({ stmts, id: DUMMY_NODE_ID, rules, span });
    }
    public mk_stmt(span: Span, kind: StmtKind): Stmt {
        return new Stmt(DUMMY_NODE_ID, kind, span);
    }
}

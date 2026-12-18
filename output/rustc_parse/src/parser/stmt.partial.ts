import { TokenKind as token, Delimiter } from "../../../rustc_ast/src/token.partial";
import { Path, AttrVec, Block, BlockCheckMode, MacCall, MacCallStmt, MacStmtStyle, Stmt, StmtKind } from "../../../rustc_ast/src/ast.partial";
import { DUMMY_NODE_ID, Span, ThinVec, Box, Ok, matches, unsupported } from "../../../../src/ast";
import { Parser as Base } from "./path.partial";

export class Parser extends Base {
    parse_stmt_mac(lo: Span, attrs: AttrVec, path: Path): Stmt {
        let self = this;
        let args = self.parse_delim_args();
        let hi = self.prev_token.span;
        let style = args.delim === Delimiter.Brace ? MacStmtStyle.Braces : MacStmtStyle.NoBraces;
        let mac = Box.new(new MacCall(path, args));
        let kind = (style === MacStmtStyle.Braces && !matches(self.token.kind, token.Dot, token.Question)) || matches(self.token.kind, token.Semi, token.Eof)
        ? StmtKind.MacCall(Box.new<MacCallStmt>({ mac, style, attrs, tokens: null })) : unsupported();
        return Ok(self.mk_stmt(Span.to(lo, hi), kind));
    }
    public mk_block(stmts: ThinVec<Stmt>, rules: BlockCheckMode, span: Span): Box<Block> {
        return Box.new<Block>({ stmts, id: DUMMY_NODE_ID, rules, span });
    }
    public mk_stmt(span: Span, kind: StmtKind): Stmt {
        return new Stmt(DUMMY_NODE_ID, kind, span);
    }
}

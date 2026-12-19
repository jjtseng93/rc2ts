import { BinOpKind, AssignOpKind, bin_precedence, bin_fixity, bin_is_comparison } from "../ast.partial";
import { TokenKind as token, Token } from "../token.partial";
import { Some, None, Option } from "../../../../src/compat";

export enum Fixity {
    Left,
    Right,
    None,
}

export class AssocOp {
    constructor(readonly bin_op: BinOpKind | null, readonly aop: AssignOpKind | null) {}
    static from_token(t: Token): Option<AssocOp> {
        if (typeof t.kind !== "number") return None;
        operators ??= new Map([
            [token.Eq, Some(Assign)],
            [token.Plus, Some(Binary(BinOpKind.Add))],
            [token.Minus, Some(Binary(BinOpKind.Sub))],
            [token.Star, Some(Binary(BinOpKind.Mul))],
            [token.Slash, Some(Binary(BinOpKind.Div))],
            [token.Percent, Some(Binary(BinOpKind.Rem))],
            [token.Caret, Some(Binary(BinOpKind.BitXor))],
            [token.And, Some(Binary(BinOpKind.BitAnd))],
            [token.Or, Some(Binary(BinOpKind.BitOr))],
            [token.Shl, Some(Binary(BinOpKind.Shl))],
            [token.Shr, Some(Binary(BinOpKind.Shr))],
            [token.PlusEq, Some(AssignOp(AssignOpKind.AddAssign))],
            [token.MinusEq, Some(AssignOp(AssignOpKind.SubAssign))],
            [token.StarEq, Some(AssignOp(AssignOpKind.MulAssign))],
            [token.SlashEq, Some(AssignOp(AssignOpKind.DivAssign))],
            [token.PercentEq, Some(AssignOp(AssignOpKind.RemAssign))],
            [token.CaretEq, Some(AssignOp(AssignOpKind.BitXorAssign))],
            [token.AndEq, Some(AssignOp(AssignOpKind.BitAndAssign))],
            [token.OrEq, Some(AssignOp(AssignOpKind.BitOrAssign))],
            [token.ShlEq, Some(AssignOp(AssignOpKind.ShlAssign))],
            [token.ShrEq, Some(AssignOp(AssignOpKind.ShrAssign))],
            [token.Lt, Some(Binary(BinOpKind.Lt))],
            [token.Le, Some(Binary(BinOpKind.Le))],
            [token.Ge, Some(Binary(BinOpKind.Ge))],
            [token.Gt, Some(Binary(BinOpKind.Gt))],
            [token.EqEq, Some(Binary(BinOpKind.Eq))],
            [token.Ne, Some(Binary(BinOpKind.Ne))],
            [token.AndAnd, Some(Binary(BinOpKind.And))],
            [token.OrOr, Some(Binary(BinOpKind.Or))],
        ]);
        return operators.get(t.kind) ?? None;
    }
    precedence() {
        return this.bin_op !== null ? bin_precedence(this.bin_op) : ExprPrecedence.Assign;
    }
    fixity() {
        return this.bin_op !== null ? bin_fixity(this.bin_op) : Fixity.Right;
    }
    is_comparison() {
        return this.bin_op !== null ? bin_is_comparison(this.bin_op) : false;
    }
}
const Assign = new AssocOp(null, null);
function Binary(op: BinOpKind) { return new AssocOp(op, null); }
function AssignOp(op: AssignOpKind) { return new AssocOp(null, op); }
let operators: Map<token, Option<AssocOp>>;

export enum ExprPrecedence {
    Jump,
    Assign,
    Range,
    LOr,
    LAnd,
    Compare,
    BitOr,
    BitXor,
    BitAnd,
    Shift,
    Sum,
    Product,
    Cast,
    Prefix,
    Unambiguous,
}

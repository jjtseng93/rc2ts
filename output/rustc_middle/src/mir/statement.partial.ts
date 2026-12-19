import { SourceInfo, StmtDebugInfos, StatementKind, BinOp, hir, arms, match, Option, Ty, TyCtxt, assert_eq } from "../../../../src/mir-statement";

export interface Statement<tcx> {
    source_info: SourceInfo,
    kind: StatementKind<tcx>,
    debuginfos: StmtDebugInfos<tcx>,
}

export const Statement = {
    new<tcx>(source_info: SourceInfo, kind: StatementKind<tcx>): Statement<tcx> {
        return { source_info, kind, debuginfos: StmtDebugInfos.default() };
    },
};

export function ty<tcx>(self: BinOp, tcx: TyCtxt<tcx>, lhs_ty: Ty<tcx>, rhs_ty: Ty<tcx>): Ty<tcx> {
    if ([BinOp.Add, BinOp.AddUnchecked, BinOp.Sub, BinOp.SubUnchecked, BinOp.Mul, BinOp.MulUnchecked, BinOp.Div, BinOp.Rem, BinOp.BitXor, BinOp.BitAnd, BinOp.BitOr].includes(self)) {
        assert_eq(lhs_ty, rhs_ty);
        return lhs_ty;
    }
    if ([BinOp.AddWithOverflow, BinOp.SubWithOverflow, BinOp.MulWithOverflow].includes(self)) {
        assert_eq(lhs_ty, rhs_ty);
        return Ty.new_tup(lhs_ty, tcx.types.bool);
    }
    if ([BinOp.Shl, BinOp.ShlUnchecked, BinOp.Shr, BinOp.ShrUnchecked, BinOp.Offset].includes(self)) {
        return lhs_ty;
    }
    if ([BinOp.Eq, BinOp.Lt, BinOp.Le, BinOp.Ne, BinOp.Ge, BinOp.Gt].includes(self)) {
        return tcx.types.bool;
    }
    throw SyntaxError();
}

export const to_hir_binop = arms<BinOp, hir.BinOpKind>([
    [[BinOp.Add, BinOp.AddWithOverflow], hir.BinOpKind.Add],
    [[BinOp.Sub, BinOp.SubWithOverflow], hir.BinOpKind.Sub],
    [[BinOp.Mul, BinOp.MulWithOverflow], hir.BinOpKind.Mul],
    [[BinOp.Div], hir.BinOpKind.Div],
    [[BinOp.Rem], hir.BinOpKind.Rem],
    [[BinOp.BitXor], hir.BinOpKind.BitXor],
    [[BinOp.BitAnd], hir.BinOpKind.BitAnd],
    [[BinOp.BitOr], hir.BinOpKind.BitOr],
    [[BinOp.Shl], hir.BinOpKind.Shl],
    [[BinOp.Shr], hir.BinOpKind.Shr],
    [[BinOp.Eq], hir.BinOpKind.Eq],
    [[BinOp.Ne], hir.BinOpKind.Ne],
    [[BinOp.Lt], hir.BinOpKind.Lt],
    [[BinOp.Gt], hir.BinOpKind.Gt],
    [[BinOp.Le], hir.BinOpKind.Le],
    [[BinOp.Ge], hir.BinOpKind.Ge],
]);

export function overflowing_to_wrapping(self: BinOp): Option<BinOp> {
    return match(self, [
        BinOp.AddWithOverflow, BinOp.Add,
        BinOp.SubWithOverflow, BinOp.Sub,
        BinOp.MulWithOverflow, BinOp.Mul,
    ]);
}

export function is_overflowing(self: BinOp): boolean {
    return overflowing_to_wrapping(self) !== null;
}

export function wrapping_to_overflowing(self: BinOp): Option<BinOp> {
    return match(self, [
        BinOp.Add, BinOp.AddWithOverflow,
        BinOp.Sub, BinOp.SubWithOverflow,
        BinOp.Mul, BinOp.MulWithOverflow,
    ]);
}

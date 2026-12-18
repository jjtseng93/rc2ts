import { Span, ThinVec, SourceScope, OUTERMOST_SOURCE_SCOPE, Statement, StmtDebugInfos, Terminator, bool } from "../../../../src/mir";

export interface SourceInfo {
    span: Span,
    scope: SourceScope,
}

export const SourceInfo = {
    outermost(span: Span): SourceInfo {
        return {span, scope: OUTERMOST_SOURCE_SCOPE};
    },
};

export interface BasicBlockData<tcx> {
    statements: ThinVec<Statement<tcx>>,
    after_last_stmt_debuginfos: StmtDebugInfos<tcx>,
    terminator: Terminator<tcx>,
    is_cleanup: bool,
}

export const BasicBlockData = {
    new<tcx>(terminator: Terminator<tcx>, is_cleanup: bool): BasicBlockData<tcx> {
        return BasicBlockData.new_stmts(ThinVec.new(), terminator, is_cleanup);
    },
    new_stmts<tcx>(statements: ThinVec<Statement<tcx>>, terminator: Terminator<tcx>, is_cleanup: bool): BasicBlockData<tcx> {
        return {statements, after_last_stmt_debuginfos: StmtDebugInfos.default(), terminator, is_cleanup, };
    },
};

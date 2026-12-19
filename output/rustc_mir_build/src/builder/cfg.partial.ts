import { Either, UnrollAttr, ThinVec, IndexVec, CFGBlock, UnterminatedBlockData, BasicBlock, BlockVec, FinalVec, BasicBlockData, SourceInfo, Terminator, TerminatorKind, Statement, StatementKind, Place, Rvalue, WithRetag, Constant, ConstOperand } from "../../../../src/mir-cfg";

export class CFG<tcx> {
    basic_blocks = new BlockVec<BasicBlock, CFGBlock<tcx>>();

    block_data(blk: BasicBlock): CFGBlock<tcx> {
        return this.basic_blocks.get(blk);
    }

    block_data_mut(blk: BasicBlock): CFGBlock<tcx> {
        return this.basic_blocks.get(blk);
    }

    assert_terminator(bb: BasicBlock): Terminator<tcx> {
        return this.block_data(bb).as_ref().left().terminator;
    }

    assert_terminator_mut(bb: BasicBlock): Terminator<tcx> {
        return this.block_data_mut(bb).as_mut().left().terminator;
    }

    statements_mut(blk: BasicBlock): ThinVec<Statement<tcx>> {
        let bb = this.basic_blocks.get(blk);
        return bb.is_left() ? bb.left().statements : bb.right().statements;
    }

    into_basic_blocks(): IndexVec<BasicBlock, BasicBlockData<tcx>> {
        const blocks = new FinalVec<BasicBlock, BasicBlockData<tcx>>();
        for (const bb of this.basic_blocks.raw) blocks.push(bb.left());
        return blocks;
    }

    start_new_block(): BasicBlock {
        return this.basic_blocks.push(Either.Right(UnterminatedBlockData.new(ThinVec.new(), false)));
    }

    start_new_cleanup_block(): BasicBlock {
        return this.basic_blocks.push(Either.Right(UnterminatedBlockData.new(ThinVec.new(), true)));
    }

    push(block: BasicBlock, statement: Statement<tcx>) {
        this.statements_mut(block).push(statement);
    }

    push_assign(block: BasicBlock, source_info: SourceInfo, place: Place<tcx>, rvalue: Rvalue<tcx>) {
        this.push(block, Statement.new(source_info, StatementKind.Assign([place, rvalue])));
    }

    push_assign_constant(block: BasicBlock, source_info: SourceInfo, temp: Place<tcx>, constant: ConstOperand<tcx>) {
        this.push_assign(block, source_info, temp, Rvalue.Use(new Constant(constant), WithRetag.Yes));
    }

    terminate(block: BasicBlock, source_info: SourceInfo, kind: TerminatorKind<tcx>): Terminator<tcx> {
        let { statements, is_cleanup } = this.block_data_mut(block).as_mut().right();
        this.block_data_mut(block).replace(Either.Left(BasicBlockData.new_stmts<tcx>(
            statements, { source_info, kind }, is_cleanup,
        )));
        return this.block_data_mut(block).as_mut().left().terminator;
    }

    goto(origin: BasicBlock, source_info: SourceInfo, target: BasicBlock): Terminator<tcx> {
        return this.goto_with_hints(origin, source_info, target, ThinVec.new());
    }

    goto_with_hints(origin: BasicBlock, source_info: SourceInfo, target: BasicBlock, loop_hint_attrs: ThinVec<UnrollAttr>): Terminator<tcx> {
        return this.terminate(origin, source_info, TerminatorKind.Goto({ target, loop_hint_attrs }));
    }

}

import { mir, FunctionCx as Base, LocalRef, Bx } from "../../../../src/codegen-statement";

export class FunctionCx<tcx> extends Base<tcx> {
    codegen_statement(bx: Bx, statement: mir.Statement<tcx>) {
        let self = this;
        self.codegen_stmt_debuginfos(bx, statement.debuginfos);
        self.set_debug_loc(bx, statement.source_info);
        const {tag, data} = statement.kind;
        switch (tag) {
            case mir.StatementKind.Assign: {
                let [place, rvalue] = data;
                let index = mir.as_local(place);
                switch (self.locals(index).tag) {
                    case LocalRef.Place: {
                        let cg_dest = self.locals(index);
                        return self.codegen_rvalue(bx, cg_dest, rvalue);
                    }
                    case LocalRef.PendingOperand: {
                        let operand = self.codegen_rvalue_operand(bx, rvalue);
                        return self.define_local(index, operand);
                    }
                }
            }
            case mir.StatementKind.StorageLive: {
                let local = data;
                let cg_place;
                if (LocalRef.Place === (cg_place = self.locals(local)).tag) cg_place.storage_live(bx);
                break;
            }
            case mir.StatementKind.StorageDead: {
                let local = data;
                let cg_place;
                if (LocalRef.Place === (cg_place = self.locals(local)).tag) cg_place.storage_dead(bx);
                break;
            }
        }
    }

}

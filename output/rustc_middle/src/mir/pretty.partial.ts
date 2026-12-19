import { BasicBlock, Body, Formatter, write, writeln, format, debug, operand, place, fmt_assert_args, Base, UnwindAction, assert_eq, start_location, comment, Writer, TyCtxt, ScopeTree, SourceScope, PrettyPrintMirOptions, RETURN_PLACE, OUTERMOST_SOURCE_SCOPE, write_mir_sig } from "../../../../src/mir-pretty";

const INDENT = "    ";
const ALIGN = 40;

export class MirWriter extends Writer {
    write_mir_fn(body: Body, w: Formatter) {
        let self = this;
        write_mir_intro(self.tcx, body, w, self.options);
        for (let block of body.basic_blocks.indices()) {
            self.write_basic_block(block, body, w);
            if (block + 1 !== body.basic_blocks.len()) writeln(w);
        }
        writeln(w, "}}");
    }

    write_basic_block(block: BasicBlock, body: Body, w: Formatter) {
        let self = this;
        let data = body.basic_blocks.get(block);
        let cleanup_text = data.is_cleanup ? " (cleanup)" : "";
        writeln(w, "{INDENT}{block:?}{cleanup_text}: {{", INDENT, "bb" + block, cleanup_text);
        let current_location = start_location(block);
        for (let statement of data.statements) {
            let indented_body = format("{INDENT}{INDENT}{statement:?};", INDENT, INDENT, debug(statement));
            if (self.options.include_extra_comments) {
                writeln(w, "{:A$} // {}{}", indented_body,
                    self.tcx.sess.verbose_internals() ? format("{current_location:?}: ", current_location) : "",
                    comment(self.tcx, statement.source_info), ALIGN);
            } else {
                writeln(w, "{indented_body}", indented_body);
            }
            current_location.statement_index += 1;
        }
        let indented_terminator = format("{0}{0}{1:?};", INDENT, INDENT, new TerminatorKind(data.terminator.kind).fmt());
        if (self.options.include_extra_comments) {
            writeln(w, "{:A$} // {}{}", indented_terminator,
                self.tcx.sess.verbose_internals() ? format("{current_location:?}: ", current_location) : "",
                comment(self.tcx, data.terminator.source_info), ALIGN);
        } else {
            writeln(w, "{indented_terminator}", indented_terminator);
        }
        writeln(w, "{INDENT}}}", INDENT);
    }

}

function write_scope_tree(tcx: TyCtxt, body: Body, scope_tree: ScopeTree, w: Formatter, parent: SourceScope, depth: number, options: PrettyPrintMirOptions) {
    let indent = depth * INDENT.length;
    for (let var_debug_info of body.var_debug_info) {
        if (var_debug_info.source_info.scope !== parent) continue;
        let indented_debug_info = format("{0:1$}debug {2:?};", INDENT, indent, var_debug_info);
        if (options.include_extra_comments) {
            writeln(w, "{0:1$} // in {2}", indented_debug_info, ALIGN, comment(tcx, var_debug_info.source_info));
        } else {
            writeln(w, "{indented_debug_info}", indented_debug_info);
        }
    }
    for (let [local, local_decl] of body.local_decls.entries()) {
        if (local_decl.source_info.scope !== parent) continue;
        let mut_str = local_decl.mutability.prefix_str();
        let indented_decl = format("{0:1$}let {2}{3:?}: {4}", INDENT, indent, mut_str, "_" + local, local_decl.ty);
        indented_decl += ";";
        let local_name = local === RETURN_PLACE ? " return place" : "";
        if (options.include_extra_comments) {
            writeln(w, "{0:1$} //{2} in {3}", indented_decl, ALIGN, local_name, comment(tcx, local_decl.source_info));
        } else {
            writeln(w, "{indented_decl}", indented_decl);
        }
    }
    let children = scope_tree.get(parent);
    if (!children) return;
    for (let child of children) {
        let child_data = body.source_scopes[child];
        assert_eq(child_data.parent_scope, parent);
        let indented_header = format("{0:1$}scope {2}{3} {{", "", indent, child, "");
        writeln(w, "{indented_header}", indented_header);
        write_scope_tree(tcx, body, scope_tree, w, child, depth + 1, options);
        writeln(w, "{0:1$}}}", "", depth * INDENT.length);
    }
}

function write_mir_intro(tcx: TyCtxt, body: Body, w: Formatter, options: PrettyPrintMirOptions) {
    write_mir_sig(tcx, body, w);
    writeln(w, "{{");
    let scope_tree = new ScopeTree();
    for (let [index, scope_data] of body.source_scopes.entries()) {
        let parent = scope_data.parent_scope;
        if (parent !== null) {
            scope_tree.entry(parent).or_default().push(index);
        } else {
            assert_eq(index, OUTERMOST_SOURCE_SCOPE);
        }
    }
    write_scope_tree(tcx, body, scope_tree, w, OUTERMOST_SOURCE_SCOPE, 1, options);
    writeln(w);
}

class TerminatorKind extends Base {
    fmt(fmt: Formatter = []): string {
        let self = this;
        self.fmt_head(fmt);
        let successor_count = self.successors().count();
        let labels = self.fmt_successor_labels();
        assert_eq(successor_count, labels.length);
        let show_unwind = self.unwind() !== null && self.unwind() !== UnwindAction.Cleanup;
        let fmt_unwind = (fmt: Formatter) => {
            write(fmt, "unwind ");
            switch (self.unwind()) {
                case UnwindAction.Continue: return write(fmt, "continue");
                case UnwindAction.Unreachable: return write(fmt, "unreachable");
                default: throw Error();
            }
        };
        if (successor_count === 0 && !show_unwind) return fmt.join("");
        if (successor_count === 0 && show_unwind) {
            write(fmt, " -> ");
            fmt_unwind(fmt);
        } else if (successor_count === 1 && !show_unwind) {
            write(fmt, " -> {:?}", self.successors().next().unwrap());
        } else {
            write(fmt, " -> [");
            for (let [i, target] of self.successors().enumerate()) {
                if (i > 0) write(fmt, ", ");
                write(fmt, "{}: {:?}", labels[i], target);
            }
            if (show_unwind) {
                write(fmt, ", ");
                fmt_unwind(fmt);
            }
            write(fmt, "]");
        }
        return fmt.join("");
    }

    fmt_head(fmt: Formatter) {
        let self = this;
        switch (self.kind.tag) {
            case "Goto": return write(fmt, "goto");
            case "SwitchInt": return write(fmt, "switchInt({discr:?})", operand(self.kind.discr));
            case "Return": return write(fmt, "return");
            case "Unreachable": return write(fmt, "unreachable");
            case "Call": {
                let {func, args, destination} = self.kind;
                write(fmt, "{destination:?} = ", place(destination));
                write(fmt, "{func:?}(", operand(func));
                let index = 0;
                for (let arg of args) {
                    if (index > 0) write(fmt, ", ");
                    write(fmt, "{:?}", operand(arg.node));
                    index++;
                }
                return write(fmt, ")");
            }
            case "Assert": {
                let {cond, expected, msg} = self.kind;
                write(fmt, "assert(");
                if (!expected) write(fmt, "!");
                write(fmt, "{cond:?}, ", operand(cond));
                fmt_assert_args(msg, fmt);
                return write(fmt, ")");
            }
        }
    }

    fmt_successor_labels(): string[] {
        let self = this;
        switch (self.kind.tag) {
            case "Return": case "Unreachable": return [];
            case "Goto": return [""];
            case "SwitchInt": {
                let targets = self.kind.targets;
                return targets.values.map(u => u.toString()).concat("otherwise");
            }
            case "Call": return self.kind.target === null ? [] : ["return"];
            case "Assert": return ["success"];
        }
    }

}

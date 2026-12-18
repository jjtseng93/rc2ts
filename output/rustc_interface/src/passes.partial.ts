import { ast, Session, Input, StripTokens, None, new_parser_from_file, new_parser_from_source_str, unwrap_or_emit_fatal, rustc_builtin_macros } from "../../../src/interface";

export async function parse(sess: Session): Promise<ast.Crate> {
    let krate = await sess.time("parse_crate", async () => {
        let instr = sess.io.input;
        let parser = unwrap_or_emit_fatal(sess.io.input.kind === Input.File
            ? await new_parser_from_file(sess.psess, instr.file, StripTokens.ShebangAndFrontmatter, None)
            : new_parser_from_source_str(sess.psess, instr.file_name(sess), instr.input, StripTokens.ShebangAndFrontmatter));
        return parser.parse_crate_mod();
    });
    let crate_root = sess.io.input.kind === Input.File ? sess.io.input.file_name(sess) : None;
    rustc_builtin_macros.cmdline_attrs.inject(krate, sess.psess, crate_root, sess.opts.unstable_opts.crate_attr);
    return krate;
}

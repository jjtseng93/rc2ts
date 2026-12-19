import * as p from "../../../src/driver-interface";

export * from "./allocator.partial";

export class Callbacks {
    config(_config: p.Config) {}
    after_crate_root_parsing(_compiler: p.Compiler, _krate: p.Crate): Compilation { return Compilation.Continue; }
    after_expansion(_compiler: p.Compiler, _tcx: p.GlobalCtxt): Compilation { return Compilation.Continue; }
    after_analysis(_compiler: p.Compiler, _tcx: p.GlobalCtxt): Compilation { return Compilation.Continue; }
}

class TimePassesCallbacks extends Callbacks {
    config(config: p.Config) {
        config.opts.trimmed_def_paths=true;
    }
}

export async function compiler_entrypoint(at_args: p.Invocation, callbacks: Callbacks) {
    const default_early_dcx = new p.EarlyDiagCtxt();
    const matches = p.handle_options(default_early_dcx, at_args);
    const warn_unspecified_edition = matches.warn_unspecified_edition;
    const sopts = p.build_session_options(default_early_dcx,matches,warn_unspecified_edition);
    const input = p.make_input(default_early_dcx, matches);
    const has_input = !!input.input;
    const [odir, ofile] = p.make_output(matches);
    const config: p.Config = {opts:sopts, input, output_file:ofile,output_dir:odir,
        psess_created:undefined, track_state:undefined, make_codegen_backend:undefined, };
    callbacks.config(config);
    await p.run_compiler(config, async compiler => {
        const sess=compiler.sess;
        const codegen_backend=compiler.codegen_backend;
        if (!has_input) {sess.dcx().fatal("no input filename given");}
        const krate = await p.parse(sess);
        if (callbacks.after_crate_root_parsing(compiler,krate) === Compilation.Stop){return;}
        const linker = p.create_and_enter_global_ctxt(compiler, krate, tcx => {
            tcx.resolver_for_lowering();
            if (callbacks.after_expansion(compiler,tcx) === Compilation.Stop){return;}
            p.write_dep_info(tcx);
            if (sess.config.opts.output_types.contains_key(p.OutputType.DepInfo) && sess.config.opts.output_types.len() === 1) {return;}
            p.full_analysis(tcx);
            if (callbacks.after_analysis(compiler,tcx) === Compilation.Stop){return;}
            if (sess.config.opts.output_types.contains_key(p.OutputType.Mir)) {
                p.emit_mir(tcx);
            }
            const metadata = p.finish_and_emit_metadata(tcx);
            const linker = p.Linker.codegen_and_build_linker(tcx,codegen_backend,metadata);
            return linker;
        });
        if (linker) linker.link(sess,codegen_backend);
    });
}

export enum Compilation { Stop , Continue , }

export async function catch_with_exit_code(f: () => Promise<void>) {
    return await p.catch_fatal_errors(f) ? 0 : 1;
}

export function main() {
    const early_dcx = new p.EarlyDiagCtxt();
    const callbacks = new TimePassesCallbacks();
    const exit_code = catch_with_exit_code(() => compiler_entrypoint(p.raw_args(early_dcx),callbacks));
    return exit_code;
}

import * as rustc_session from "../../../src/driver-interface";

export async function run_compiler(config: rustc_session.Config, f: rustc_session.Run) {
    config.input.events.push("run_compiler");
    const early_sess = rustc_session.build_early_session(config.opts);
    const codegen_backend = config.make_codegen_backend?.(early_sess) ?? rustc_session.get_codegen_backend(early_sess);
    const [codegen_backend_init, target_config] = codegen_backend.init(early_sess);
    const sess = rustc_session.build_session(early_sess,codegen_backend_init,
        {input:config.input,output_dir:config.output_dir,output_file:config.output_file, });
    const psess_created = config.psess_created;
    if (psess_created) psess_created(sess.psess);
    const track_state = config.track_state;
    if (track_state) track_state(sess);
    const compiler = {sess,codegen_backend, };
    const res = rustc_session.catch_unwind();
    try { await f(compiler); } catch (err) { res.err(err); }
    compiler.sess.finish_diagnostics();
    if (res.is_ok()) {
        compiler.sess.dcx().abort_if_errors();
    }
    compiler.sess.dcx().flush_delayed();
    if (!res.is_ok()) rustc_session.resume_unwind(res);
}

import {item} from "./fragment";
import {rustTokens} from "./rust";
import {fragmentResult,fragmentSource,requireShape} from "./session-fragment";

// Project an ordered subset of a function. Each lowering consumes the real
// upstream tokens. Stop when a required operation vanishes or changes order.
class Projection {
  private pos=0;
  readonly selected:string[]=[];
  constructor(private body:string[]){}
  take(text:string){
    const pattern=rustTokens(text);
    while(this.pos<this.body.length && !pattern.every((t,i)=>this.body[this.pos+i]===t))this.pos++;
    requireShape(this.pos<this.body.length,text);
    const selected=this.body.slice(this.pos,this.pos+pattern.length);
    this.pos+=selected.length;
    this.selected.push(...selected);
    return selected.join("");
  }
  source(head:string[]){return [...head,"{",...this.selected,"}"].join(" ");}
}

export async function interfaceFragment(source?:string){
  const path="rustc_interface/src/interface",tokens=await fragmentSource(path,source);
  const fn=item(tokens,"fn","run_compiler"),p=new Projection(fn.body);
  const trace=p.take('trace!("run_compiler");').split('"')[1];
  const early=p.take("let early_sess = rustc_session::build_early_session(config.opts,");
  p.take(");");
  p.take("let mut codegen_backend = match config.make_codegen_backend {");
  p.take("None => util::get_codegen_backend(");
  p.take("),");
  p.take("Some(make_codegen_backend) => { make_codegen_backend(&early_sess) }");
  p.take("};");
  p.take("let (codegen_backend_init, target_config) = codegen_backend.init(&early_sess);");
  const build=p.take("let mut sess = rustc_session::build_session(early_sess,codegen_backend_init,");
  const fields=p.take("CompilerIO {input:config.input,output_dir:config.output_dir,output_file:config.output_file,");
  p.take("},");
  p.take(");");
  const hooks=["psess_created","track_state"].map((hook,i)=>{
    const arg=i===0?"&mut sess.psess":"&sess";
    p.take("if let Some("+hook+") = config."+hook+" {");
    const call=p.take(hook+"("+arg+");").replace(/&(?:mut)?/,"");
    p.take("}");
    return "    const "+hook+" = config."+hook+";\n    if ("+hook+") "+call;
  });
  const compiler=p.take("let compiler = Compiler {sess,codegen_backend,");
  p.take("};");
  p.take("let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&compiler)));");
  const finish=p.take("compiler.sess.finish_diagnostics();");
  p.take("if res.is_ok() {");
  const abort=p.take("compiler.sess.dcx().abort_if_errors();");
  p.take("}");
  const flush=p.take("compiler.sess.dcx().flush_delayed();");
  p.take("let res = match res { Ok(res) => res, Err(err) => std::panic::resume_unwind(err), };");
  p.take("res");
  const ts=`import * as rustc_session from "../../../src/driver-interface";

export async function run_compiler(config: rustc_session.Config, f: rustc_session.Run) {
    config.input.events.push("${trace}");
    const early_sess = ${early.split("=")[1].replace("::",".").slice(0,-1)});
    const codegen_backend = config.make_codegen_backend?.(early_sess) ?? rustc_session.get_codegen_backend(early_sess);
    const [codegen_backend_init, target_config] = codegen_backend.init(early_sess);
    const sess = ${build.split("=")[1].replace("::",".")}
        ${fields.slice(fields.indexOf("{"))} });
${hooks.join("\n")}
    const compiler = ${compiler.slice(compiler.indexOf("{"))} };
    const res = rustc_session.catch_unwind();
    try { await f(compiler); } catch (err) { res.err(err); }
    ${finish}
    if (res.is_ok()) {
        ${abort}
    }
    ${flush}
    if (!res.is_ok()) rustc_session.resume_unwind(res);
}
`;
  return fragmentResult(path,p.source(fn.head),ts);
}

export async function driverImplFragment(source?:string){
  const path="rustc_driver_impl/src/lib",t=await fragmentSource(path,source);
  const trait=item(t,"trait","Callbacks"),comp=item(t,"enum","Compilation");
  const stages=["after_crate_root_parsing","after_expansion","after_analysis"];
  const methods=stages.map((stage,i)=>{
    const method=item(trait.body,"fn",stage);
    requireShape(method.head.includes(i?"_tcx":"_krate") && method.body.join("")==="Compilation::Continue",stage);
    return "    "+stage+"(_compiler: p.Compiler, "+(i?"_tcx: p.GlobalCtxt":"_krate: p.Crate")+
      "): Compilation { return "+method.body.join("").replace("::",".")+"; }";
  });
  const impl=item(t,"impl","Callbacks"),config=item(impl.body,"fn","config");
  requireShape(impl.head.includes("TimePassesCallbacks") && !item(trait.body,"fn","config").body.length,"Callbacks");
  const c=new Projection(config.body);
  const trim=c.take("config.opts.trimmed_def_paths = true;");
  const entry=item(t,"fn","compiler_entrypoint"),p=new Projection(entry.body);
  p.take("let mut default_early_dcx = EarlyDiagCtxt::new(ErrorOutputType::default());");
  p.take("let (matches, help_only) = match handle_options(&default_early_dcx, &args) {");
  p.take("HandledOptions::Normal(matches) => (matches, false),");
  p.take("};");
  const opts=p.take("let sopts = config::build_session_options(&mut default_early_dcx, &matches, warn_unspecified_edition);");
  p.take("let input = make_input(&default_early_dcx, &matches.free);");
  p.take("let has_input = input.is_some();");
  p.take("let (odir, ofile) = make_output(&matches);");
  p.take("let mut config = interface::Config { opts:sopts,");
  p.take("input:input.unwrap_or(Input::File(PathBuf::new())),");
  const outputs=p.take("output_file:ofile, output_dir:odir,");
  const hooks=["psess_created","track_state","make_codegen_backend"].map(field=>p.take(field+": None,").replace("None","undefined"));
  p.take("};");
  const configure=p.take("callbacks.config(&mut config);").replace("&mut","");
  p.take("interface::run_compiler(config, |compiler| {");
  const binds=["sess","codegen_backend"].map((name,i)=>p.take("let "+name+" = &"+(i?"*":"")+"compiler."+name+";").replace(/&\*?/,"").replace("let","const "));
  const fatal=p.take('if !has_input {sess.dcx().fatal("no input filename given");}').replace("if!has_input","if (!has_input) ");
  const parse=p.take("let mut krate = passes::parse(sess);").replace("letmutkrate=","const krate = await ").replace("passes::","p.");
  function stop(i:number){
    const call=p.take("if callbacks."+stages[i]+"(compiler,"+(i?"tcx":"&mut krate")+") == Compilation::Stop { return "+(i?"None":"")+"; }");
    return call.replace("ifcallbacks","if (callbacks").replace("&mut","").replace("==Compilation::Stop"," === Compilation.Stop)").replace("returnNone","return");
  }
  const parsed=stop(0);
  p.take("let linker = create_and_enter_global_ctxt(compiler, krate, |tcx| {");
  const resolve=p.take("let _ = tcx.resolver_for_lowering();").split("=")[1];
  const expanded=stop(1);
  const pass=(name:string)=>p.take("passes::"+name+"(tcx);").replace("passes::","p.");
  const deps=pass("write_dep_info");
  const only=p.take("if sess.opts.output_types.contains_key(&OutputType::DepInfo) && sess.opts.output_types.len() == 1 {return None;}");
  p.take("rustc_interface::");
  const analysis=pass("full_analysis"),analyzed=stop(2);
  const mir=p.take("if sess.opts.output_types.contains_key(&OutputType::Mir) {");
  p.take("if let Err(error) = pretty::emit_mir(tcx) {");
  p.take("} }");
  const metadata=p.take("let metadata = passes::finish_and_emit_metadata(tcx);");
  const linker=p.take("let linker = Linker::codegen_and_build_linker(tcx, codegen_backend, metadata);");
  p.take("Some(linker) });");
  p.take("if let (Some(linker), incr_comp_session) = linker {");
  const link=p.take("linker.link(sess, incr_comp_session, codegen_backend);").replace("incr_comp_session,","");
  p.take("} })");
  const main=item(t,"fn","main"),m=new Projection(main.body),attempt=item(t,"fn","catch_with_exit_code");
  m.take("let early_dcx = EarlyDiagCtxt::new(ErrorOutputType::default());");
  m.take("let mut callbacks = TimePassesCallbacks::default();");
  const exit=m.take("let exit_code = catch_with_exit_code(|| compiler_entrypoint(&args::raw_args(&early_dcx), &mut callbacks));");
  m.take("exit_code");
  requireShape(attempt.body.join("")==="matchcatch_fatal_errors(f){Ok(status)=>status.report(),_=>ExitCode::FAILURE,}","catch_with_exit_code");
  const mod=new Projection(t);
  mod.take("mod allocator;");
  const rust=[mod.selected.join(" "),trait.tokens.join(" "),impl.head.join(" ")+" { "+c.source(config.head)+" }",p.source(entry.head),comp.tokens.join(" "),attempt.tokens.join(" "),m.source(main.head)].join("\n");
  function condition(s:string){
    return s.replace("ifsess.","if (sess.config.").replace("&&sess."," && sess.config.").replace("&OutputType::","p.OutputType.").replace("==1"," === 1").replace("{",") {").replace("returnNone","return");
  }
  const ts=`import * as p from "../../../src/driver-interface";

export * from "./allocator.partial";

export class Callbacks {
    config(_config: p.Config) {}
${methods.join("\n")}
}

class TimePassesCallbacks extends Callbacks {
    config(config: p.Config) {
        ${trim}
    }
}

export async function compiler_entrypoint(at_args: p.Invocation, callbacks: Callbacks) {
    const default_early_dcx = new p.EarlyDiagCtxt();
    const matches = p.handle_options(default_early_dcx, at_args);
    const warn_unspecified_edition = matches.warn_unspecified_edition;
    ${opts.replace("letsopts=config::","const sopts = p.").replace("&mut","").replace("&","")}
    const input = p.make_input(default_early_dcx, matches);
    const has_input = !!input.input;
    const [odir, ofile] = p.make_output(matches);
    const config: p.Config = {opts:sopts, input, ${outputs}
        ${hooks.join(" ")} };
    ${configure}
    await p.run_compiler(config, async compiler => {
        ${binds.join("\n        ")}
        ${fatal}
        ${parse}
        ${parsed}
        const linker = p.create_and_enter_global_ctxt(compiler, krate, tcx => {
            ${resolve}
            ${expanded}
            ${deps}
            ${condition(only)}
            ${analysis}
            ${analyzed}
            ${condition(mir)}
                p.emit_mir(tcx);
            }
            ${metadata.replace("letmetadata=","const metadata = ").replace("passes::","p.")}
            ${linker.replace("letlinker=","const linker = p.").replace("::",".")}
            return linker;
        });
        if (linker) ${link}
    });
}

export enum Compilation { ${comp.body.join(" ")} }

export async function catch_with_exit_code(f: () => Promise<void>) {
    return await p.catch_fatal_errors(f) ? 0 : 1;
}

export function main() {
    const early_dcx = new p.EarlyDiagCtxt();
    const callbacks = new TimePassesCallbacks();
    ${exit.replace("letexit_code=","const exit_code = ").replace("||","() => ").replace("&args::","p.").replace("&early","early").replace("&mut","")}
    return exit_code;
}
`;
  return fragmentResult(path,rust,ts);
}

export async function allocatorFragment(){
  const allocator=await fragmentSource("rustc_driver_impl/src/allocator");
  const arm=allocator.slice(allocator.lastIndexOf("macro_rules"));
  requireShape(allocator.join("").endsWith('#[cfg(not(feature="jemalloc"))]#[macro_export]macro_rules!override_c_allocator_in_binary{()=>{};}'),"non-jemalloc allocator");
  return fragmentResult("rustc_driver_impl/src/allocator",arm.join(" "),"export function "+arm[2]+"() {}\n");
}

export async function driverFragment(source?:string){
  const path="rustc_driver/src/lib",t=await fragmentSource(path,source);
  const glob=t.slice(t.indexOf("pub"));
  requireShape(glob.join("")==="pubuserustc_driver_impl::*;","driver re-export");
  return fragmentResult(path,t.join(" "),'export * from "#'+glob[2]+'::";\n');
}

export async function mainFragment(source?:string){
  const path="rustc/src/main",t=await fragmentSource(path,source);
  const fn=item(t,"fn","main"),use=t.slice(t.indexOf("use"),t.indexOf("fn"));
  const driver=use[7],code=use[5],allocator=use[9];
  requireShape(use.join("")==="usestd::process::ExitCode;rustc_driver::override_c_allocator_in_binary!();" &&
    fn.head.join("")==="fnmain()->ExitCode" && fn.body.join("")===driver+"::main()","rustc main");
  const ts=`import {${driver}, ${code}} from "./deps";

${driver}.${allocator}();

export function main(): ${code} {
    return ${fn.body.join("").replace("::",".")};
}
`;
  const deps=`export * as ${driver} from "../../${driver}/src/lib.partial";
export type ${code} = Promise<number>;
`;
  return {...fragmentResult(path,t.join(" "),ts),deps};
}

export async function driverFragments(){
  const main=await mainFragment();
  return [await interfaceFragment(),await allocatorFragment(),await driverImplFragment(),await driverFragment(),main,
    {target:main.target.replace("main.partial.ts","deps.ts"),ts:main.deps,report:"rustc/src/deps.ts"}];
}

if(import.meta.main){
  for(const f of await driverFragments()){
    console.log(f.report);
    await Bun.write(f.target,f.ts);
  }
}

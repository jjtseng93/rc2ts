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
  p.take("let mut codegen_backend = match config.make_codegen_backend {");
  p.take("None => util::get_codegen_backend(");
  p.take("Some(make_codegen_backend) => { make_codegen_backend(&early_sess) }");
  p.take("let (codegen_backend_init, target_config) = codegen_backend.init(&early_sess);");
  const build=p.take("let mut sess = rustc_session::build_session(early_sess,codegen_backend_init,");
  const fields=p.take("CompilerIO {input:config.input,output_dir:config.output_dir,output_file:config.output_file,");
  const hooks=["psess_created","track_state"].map((hook,i)=>{
    const arg=i===0?"&mut sess.psess":"&sess";
    p.take("if let Some("+hook+") = config."+hook+" {");
    const call=p.take(hook+"("+arg+");").replace(/&(?:mut)?/,"");
    p.take("}");
    return "    const "+hook+" = config."+hook+";\n    if ("+hook+") "+call;
  });
  const compiler=p.take("let compiler = Compiler {sess,codegen_backend,");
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
    const res = await rustc_session.catch_unwind(() => f(compiler));
    ${finish}
    if (res.is_ok()) {
        ${abort}
    }
    ${flush}
    if (!res.is_ok()) rustc_session.resume_unwind(res.err);
}
`;
  return fragmentResult(path,p.source(fn.head),ts);
}

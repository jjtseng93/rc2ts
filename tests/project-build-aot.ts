import {env,HostPath} from "../src/host-exec";
import {Dirs,RelPath} from "../output/rustc_codegen_cranelift/build_system/path";
import {Compiler,CargoProject,LogGroup,ensure_empty_dir,copy_dir_recursively,try_hard_link}
  from "../output/rustc_codegen_cranelift/build_system/utils";
import {build_backend} from "../output/rustc_codegen_cranelift/build_system/build_backend";

const dir=env.var("RC2TS_PROJECT_TEST"),mode=env.var("RC2TS_PROJECT_MODE");
if(!dir||!mode||!dir.includes("/rc2ts-project-"))throw Error("missing project fixture");
const root=new HostPath(dir);
const dirs=new Dirs(root,root.join("download"),root.join("build"),root.join("dist"),true);
const compiler=new Compiler(root.join("cargo"),root.join("rustc"),root.join("rustdoc"),
  ["-Copt-level=1"],["文件 🌈"],"aarch64-unknown-linux-gnu",[]);
if(mode==="files"){
  await ensure_empty_dir(dir+"/dest");
  await copy_dir_recursively(dir+"/source",dir+"/dest");
  await try_hard_link(dir+"/source/🦀",dir+"/hard");
  await try_hard_link(dir+"/source/🦀",dir+"/existing");
  await CargoProject.new(RelPath.source("."),"stale").clean(dirs);
}else{
  compiler.set_cross_linker_and_runner();
  console.log(compiler.run_with_runner("some tool").debug());
  const proj=CargoProject.new(RelPath.build("測試"),"tests");
  console.log(proj.test(compiler,dirs).debug());
  console.log(proj.run(compiler,dirs).debug());
  const path=build_backend(dirs,compiler,true,true);
  console.log(path.text);
  LogGroup.guard("next").drop();
}

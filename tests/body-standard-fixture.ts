import {join} from "node:path";
import {hostCfg,rustTokens} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";

type Options={modules?:Record<string,string>;alloc?:Record<string,string>;inputs?:string;prelude?:string};
async function crate(base:string,name:string,lib:string,deps=""){
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="0.1.0"\nedition="2024"\n'+deps);
  await Bun.write(join(base,"src/lib.rs"),lib);
}
export async function standardLibrary(dir:string,options:Options={}){
  const sys=join(dir,"library");
  const modules={
    marker:"pub trait Copy {} pub struct PhantomData<T>;",
    clone:"pub trait Clone {}",
    cmp:"pub trait PartialEq {} pub trait Eq {} pub trait Ord {} pub trait PartialOrd {}",
    default:"pub trait Default {}",
    ...options.modules,
  };
  const names=Object.keys(modules);
  for(const [module,source] of Object.entries(modules))await Bun.write(join(sys,"core/src/"+module+".rs"),source);
  await crate(join(sys,"core"),"core",names.map(n=>"pub mod "+n+";").join("\n"));
  let extra="",deps="";
  if(options.alloc){
    for(const [module,source] of Object.entries(options.alloc))await Bun.write(join(sys,"alloc/src/"+module+".rs"),source);
    const names=Object.keys(options.alloc);
    await crate(join(sys,"alloc"),"alloc",names.map(n=>"pub mod "+n+";").join("\n"),'[dependencies]\ncore={path="../core"}\n');
    extra="pub use alloc::{"+names.join(",")+"};";
    deps='alloc={path="../alloc"}\n';
  }
  await crate(join(sys,"std"),"std",`pub use core::{${names.join(",")}};
${extra}
pub mod prelude { pub mod rust_2024 {
  pub use core::{marker::Copy,clone::Clone,default::Default,cmp::{PartialEq, Eq, PartialOrd, Ord}};
  ${options.prelude??""}
}}`,'[dependencies]\ncore={path="../core"}\n'+deps);
  return sys;
}
export async function standardFixture(dir:string,rs:string,arch:string,options:Options={}){
  const sys=await standardLibrary(dir,options),root=join(dir,"caller"),out=join(dir,arch);
  await crate(root,"caller","pub mod inputs; pub mod subject;");
  await Bun.write(join(root,"src/inputs.rs"),options.inputs??"");
  const file=join(root,"src/subject.rs");
  await Bun.write(file,rs);
  const idx=moduleIndex(root,out,hostCfg(arch,"linux"),new Map(),sys);
  const target=idx.target(file),resolver=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(rs,true),resolver.recordIndex!(),resolver);
  await Bun.write(target,ts);
  await idx.writePaths(new Map([[file,ts]]));
  return {out,ts,target,cfg:join(out,"tsconfig.json"),main:join(out,"main.ts")};
}

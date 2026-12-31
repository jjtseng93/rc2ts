import {existsSync,readFileSync,realpathSync} from "node:fs";
import {dirname,join,relative,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {deriveRegistration} from "./derivation";

export const root=realpathSync(resolve(import.meta.dir,"../compiler")),original=join(dirname(root),"output");
const options=sourceOptions(["--compiler-targets"]);
const paths=async(out:string)=>(await Bun.file(join(out,"tsconfig.json")).json())
  .compilerOptions.paths as Record<string,string[]>;

export async function diagnosticFixture(dir:string){
    const sys=join(dir,"library"),dep=join(dir,"tracing-0.1.0");
    for(const name of ["core","std"])await Bun.write(join(sys,name,"Cargo.toml"),
      '[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2021"\n'+
      (name==="std"?'[dependencies]\ncore={path="../core"}\n':""));
    await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::{fmt,io,num,error}; pub mod path; pub mod str {}");
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod fmt; pub mod io; pub mod num; pub mod error;");
    await Bun.write(join(sys,"core/src/error.rs"),"pub trait Error {}");
    await Bun.write(join(sys,"core/src/fmt.rs"),"pub trait Debug { fn fmt(&self,f:&mut Formatter<'_>)->Result; }"+
      "pub trait Display { fn fmt(&self,f:&mut Formatter<'_>)->Result; }"+
      "pub struct Formatter<'a> { text:&'a mut String } pub struct Error; pub type Result=core::result::Result<(),Error>;");
    await Bun.write(join(sys,"core/src/io.rs"),"mod error; pub use error::Error;");
    await Bun.write(join(sys,"core/src/io/error.rs"),"pub struct Error;");
    await Bun.write(join(sys,"std/src/path.rs"),"pub struct Path; pub struct PathBuf;");
    await Bun.write(join(sys,"core/src/num.rs"),"mod error; mod nonzero; pub use error::ParseIntError; pub use nonzero::NonZero;");
    await Bun.write(join(sys,"core/src/num/error.rs"),"pub struct ParseIntError;");
    await Bun.write(join(sys,"core/src/num/nonzero.rs"),"pub struct NonZero<T>(T);");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`#[macro_export] macro_rules! debug {
      ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
    }`);
    const previous=await paths(original);
    return async (arch:string,env?:Map<string,string>)=>{
      const out=join(dir,arch),providers=new Map<string,string>();
      const index=moduleIndex(root,out,hostCfg(arch,"linux"),await deriveRegistration(dir),sys,[dep],undefined,undefined,env,options.targets);
      function resolver(file:string){
        return index.resolver(file,index.target(file),dep=>{
          const path=join(original,relative(out,index.target(dep)));
          if(!existsSync(path))return;
          const code=readFileSync(path,"utf8");
          providers.set(dep,code);
          return code;
        },true);
      }
      async function configure(){
        await index.writePaths(providers);
        const global:Record<string,string[]>={};
        for(const [k,v] of Object.entries(previous))global[k]=v.map(path=>resolve(original,path));
        for(const [k,v] of Object.entries(await paths(out)))global[k]=v.map((path,i)=>{
          const local=resolve(out,path);
          return existsSync(local)?local:resolve(original,previous[k]?.[i]??path);
        });
        const config=join(dir,"tsconfig.json"),main=join(dir,"main.ts");
        await Bun.write(config,JSON.stringify({compilerOptions:{paths:global,target:"ESNext",module:"Preserve",moduleResolution:"Bundler"}}));
        // Each architecture has its own generated tsconfig. Its provider
        // paths also need to point at the translated dependency tree.
        await Bun.write(join(out,"tsconfig.json"),Bun.file(config));
        return {config,main};
      }
      return {index,resolver,providers,configure};
    };
}

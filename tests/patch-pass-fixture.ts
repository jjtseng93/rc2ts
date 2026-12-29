import {expect} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {passSources} from "./pass-sources";

export async function verifyPass(name:string|{file:string},probe:(source:string,gen:(text:string)=>string)=>void,library?:string,extra:string[]=[]){
  const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
  const file=join(compiler,typeof name==="string"?"rustc_mir_transform/src/"+name+".rs":name.file),source=readFileSync(file,"utf8");
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-queue-"));
  try{
    const options=sourceOptions(["--compiler-targets",...(library?["--library="+library]:[])]),vec=join(dir,"thin-vec-0.2.21");
    const [tracing,hash,attr]=await passSources(dir);
    const hashTypes=join(hash,"src/lib.rs");
    await Bun.write(hashTypes,readFileSync(hashTypes,"utf8")+"\npub type FxHashSet<V> = std::collections::HashSet<V, FxBuildHasher>;");
    const macros=join(tracing,"src/macros.rs");
    await Bun.write(macros,readFileSync(macros,"utf8")+`
#[macro_export]
macro_rules! debug {
    ($($arg:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($arg)*) };
}
`);
    await Bun.write(join(vec,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"\n');
    await Bun.write(join(vec,"src/lib.rs"),`
      #[macro_export] macro_rules! thin_vec{
        (@UNIT $($t:tt)*) => (());
        ($($x:expr),*) => ({
          let len = [$($crate::thin_vec!(@UNIT $x)),*].len();
          let mut vec = $crate::ThinVec::with_capacity(len);
          $(vec.push($x);)*
          vec
        });
      }
      pub struct ThinVec<T>(Vec<T>);
      impl<T> ThinVec<T>{
        pub fn with_capacity(cap:usize)->Self{ThinVec(Vec::with_capacity(cap))}
        pub fn push(&mut self,val:T){self.0.push(val)}
      }
    `);
    options.crateSources=[tracing,hash,attr,vec,...extra];
    for(const arch of ["arm64","x64"]){
      const index=translationIndex(compiler,join(root,"output"),hostCfg(arch,"linux"),options);
      const target=index.target(file);
      const r=index.resolver(file,target,dep=>{
        const path=index.target(dep);
        if(existsSync(path))return readFileSync(path,"utf8");
      },true);
      const ts=translate(source,target,r);
      expect(readFileSync(target,"utf8")).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      for(const note of source.match(/\/\/[^\n]+/g)??[])expect(ts).toContain(note);
      const gen=(text:string)=>translate(text,target,r);
      probe(source,gen);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
}

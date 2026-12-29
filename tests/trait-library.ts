import {join} from "node:path";

// Parsed attributes include stability records with a NonZero feature ID.
// Preserve the separate std surfaces exercised by the two lookup paths.
export async function parserLibrary(dir:string,mode:"str"|"iter"){
  const sys=join(dir,"library");
  for(const crate of ["std","core"]){
    await Bun.write(join(sys,crate,"Cargo.toml"),'[package]\nname="'+crate+'"\nedition="2024"\n');
  }
  const extra=mode==="iter"?"pub mod iter {}":"pub use core::str;";
  await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::num;"+extra);
  await Bun.write(join(sys,"core/src/lib.rs"),`
pub mod num {pub struct NonZero<T>(T);}
pub mod str {pub mod traits {pub trait FromStr{}} pub use traits::FromStr;}
`);
  return sys;
}

import {join} from "node:path";
import {passSources} from "./pass-sources";

export async function inputs(dir:string){
  const deps=await passSources(dir);
  await Bun.write(join(deps[0],"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
  const ena=join(dir,"ena-0.14.4");
  await Bun.write(join(ena,"Cargo.toml"),'[package]\nname="ena"\nversion="0.14.4"\nedition="2021"\n');
  await Bun.write(join(ena,"src/lib.rs"),"pub mod undo_log;pub mod unify;pub mod snapshot_vec;");
  await Bun.write(join(ena,"src/unify/mod.rs"),"mod backing_vec; pub use self::backing_vec::Delegate;");
  await Bun.write(join(ena,"src/unify/backing_vec.rs"),"pub struct Delegate<K>(PhantomData<K>);");
  await Bun.write(join(ena,"src/snapshot_vec.rs"),"pub enum UndoLog<D:SnapshotVecDelegate>{NewElem(usize),SetElem(usize,D::Value),Other(D::Undo),}");
  await Bun.write(join(ena,"src/undo_log.rs"),`
    pub trait Rollback<U>{fn reverse(&mut self,undo:U);}
    pub trait UndoLogs<T>{
        fn in_snapshot(&self)->bool{self.num_open_snapshots()>0}
        fn num_open_snapshots(&self)->usize;
        fn push(&mut self,undo:T);
        fn clear(&mut self);
        fn extend<I>(&mut self,undos:I) where I: IntoIterator<Item=T>;
    }`);
  return [...deps,ena];
}

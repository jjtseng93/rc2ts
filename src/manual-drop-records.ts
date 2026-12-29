import {bind,print,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {includes} from "./clock-inputs";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

// The upstream move transfers ownership out of ManuallyDrop. The extracted
// handle is an ordinary local again, including on an exceptional exit.
export function manualDropRecords(tokens:Row,{scope}:RecordIndex){
  const {imports,header,items,footer}=sections(tokens);
  if(!bind(imports,"use std::mem::ManuallyDrop;use std::path::Path;use tempfile::TempDir;")||items.length!==4)return;
  const [record,release,borrow,create]=items;
  const decl=read(record.body,"#[derive(Debug)]pub struct @type{@slot:ManuallyDrop<TempDir>,@flag:bool,}");
  const drop=read(release.body,`impl Drop for @type{
    fn drop(&mut self){
      let @handle=unsafe{ManuallyDrop::take(&mut self.@slot)};
      if self.@flag{let _=@handle.keep();}
    }
  }`,decl);
  read(borrow.body,"impl AsRef<Path> for @type{fn as_ref(&self)->&Path{self.@slot.path()}}",decl);
  const init=read(create.body,`impl @type{
    pub fn @make(@value:TempDir,@keep:bool)->@type{
      @type{@slot:ManuallyDrop::new(@value),@flag:@keep}
    }
  }`,decl);
  const reserved=["TempDir","ManuallyDrop","Path","Drop","AsRef","implDrop","implAsRef","bool","self",decl.type[0]];
  distinct([...reserved,drop.handle[0]]);
  distinct([...reserved,init.value[0],init.keep[0]]);
  distinct([decl.slot[0],decl.flag[0]]);
  need(!["__proto__","constructor","prototype"].includes(init.make[0]),"reserved constructor");
  need(scope.find(["ManuallyDrop"])?.external==="core::mem::manually_drop::ManuallyDrop"&&
    scope.find(["Path"])?.external==="std::path::Path"&&scope.prelude("Drop")&&scope.prelude("AsRef")&&
    scope.primitive("bool"),"manual drop traits");
  const h=scope.find(["TempDir"]);
  need(h?.name==="TempDir"&&h.kind==="struct"&&h.owner.id==="tempfile::dir"&&
    h.owner.registry?.startsWith("tempfile-3."),"unavailable tempfile provider");
  const provider=h.owner.packageTokens?.();
  need(provider,"missing tempfile owner");
  const signature=(pattern:string)=>need(includes(provider,pattern),"unexpected TempDir contract");
  signature("pub fn disable_cleanup(&mut self,disable_cleanup:bool){self.disable_cleanup=disable_cleanup}");
  signature("pub fn path(&self)->&path::Path{self.path.as_ref()}");
  signature(`pub fn keep(mut self)->PathBuf{
    self.disable_cleanup(true);mem::replace(&mut self.path,PathBuf::new().into_boxed_path()).into()
  }`);
  signature(`impl Drop for TempDir{
    fn drop(&mut self){if !self.disable_cleanup{let _=remove_dir_all(self.path());}}
  }`);
  return [...header,'import {ManuallyDrop,Path,TempDir,bool,Drop,AsRefImpl as AsRef} from "@rc2ts/host";',
    "",...record.docs,...record.comments,print(decl,`export type @type = {
    @slot: ManuallyDrop<TempDir>,
    @flag: bool,
}`),
    "",...release.docs,...release.comments,print(drop,`export const implDrop: Drop<@type> = {
    drop(self) {
        using @handle = ManuallyDrop.take(self.@slot);
        if (self.@flag) {
            let _ = @handle.keep();
        }
    }
}`),
    "",...borrow.docs,...borrow.comments,print(decl,`export const implAsRef: AsRef<Path,@type> = {
    as_ref(self) {
        return self.@slot.path();
    }
}`),
    "",...create.docs,...create.comments,print(init,`export const @type = {
    @make(@value: TempDir, @keep: bool): @type {
        return { @slot: ManuallyDrop.new(@value), @flag: @keep }
    }
}`),...footer,""].join("\n");
}

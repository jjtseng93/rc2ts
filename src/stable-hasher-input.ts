// Keep the canonical type alias and writer checks shared by the compiler
// adapters. A spelling such as "StableHasher" alone is not sufficient.
import {requireCode,source} from "./jit-lanes";
import {ensure} from "./body-inputs";
import type {RecordBinding} from "./record-index";

export function stableSink(b?:RecordBinding):b is RecordBinding&{fixedAlias:true;name:"StableSipHasher128"}{
  return !!b?.fixedAlias&&b.kind==="type"&&b.owner.registry==="rustc-stable-hash-0.1.2"&&
    b.owner.id==="rustc_stable_hash::hashers"&&b.name==="StableSipHasher128";
}
export function stableSource(binding:RecordBinding|undefined){
  ensure(stableSink(binding),"stable hashing backend");
  const pkg=binding.owner.parent?.();
  requireCode(source(pkg),"pub type StableSipHasher128=super::StableHasher<SipHasher128>;");
  const ext=source(pkg?.child("stable_hasher"));
  requireCode(ext,"fn write(&mut self,bytes:&[u8]){self.state.write(bytes);}");
  requireCode(ext,"fn write_usize(&mut self,i:usize){self.state.short_write((i as u64).to_le_bytes());}");
  return ext;
}
export function stableConstructor(binding:RecordBinding|undefined){
  const ext=stableSource(binding);
  requireCode(ext,"pub fn new()->Self{Default::default()}");
  requireCode(ext,"pub fn finish<W:FromStableHash<Hash=H::Hash>>(self)->W{W::from(self.state.finish())}");
  const sip=source(binding?.owner.parent?.()?.child("sip128"));
  requireCode(sip,"fn c_rounds(state:&mut State){compress!(state);}");
  requireCode(sip,"fn d_rounds(state:&mut State){compress!(state);compress!(state);compress!(state);}");
  return ext;
}
export function compactWord(ext:string[]){
  requireCode(ext,"if value<0xFF{self.state.write_u8(value as u8);}else{hash_value(&mut self.state,value);}");
  requireCode(ext,"state.write_u8(0xFF);state.short_write(value.to_le_bytes());");
}

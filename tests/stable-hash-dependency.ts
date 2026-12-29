import {join} from "node:path";

export async function hashDependency(dir:string){
    const h=join(dir,"rustc-stable-hash");
    await Bun.write(join(h,"Cargo.toml"),'[package]\nname="rustc-stable-hash"\nversion="0.1.2"\nedition="2021"');
    await Bun.write(join(h,"src/lib.rs"),`mod stable_hasher;
      pub mod hashers {pub type StableSipHasher128=super::StableHasher<SipHasher128>;}
      pub use hashers::StableSipHasher128;`);
    await Bun.write(join(h,"src/stable_hasher.rs"),`impl<H> StableHasher<H>{
      fn write_usize(&mut self,i:usize){self.state.short_write((i as u64).to_le_bytes());}
      fn write(&mut self,bytes:&[u8]){self.state.write(bytes);}
      fn write_isize(&mut self,i:isize){
        let value=i as u64;
        fn hash_value<H>(state:&mut H,value:u64){
            state.write_u8(0xFF);state.short_write(value.to_le_bytes());
        }
        if value<0xFF{self.state.write_u8(value as u8);}else{hash_value(&mut self.state,value);}
      }
    }`);
    return h;
}

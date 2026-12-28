import {join} from "node:path";

export async function tableInput(work:string){
    const dep=join(work,"odht-0.3.1");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="odht"\nversion="0.3.1"\nedition="2021"\n[features]\nnightly=[]\n');
    await Bun.write(join(dep,"src/lib.rs"),`
      mod unhash;pub use unhash::UnHashFn;
      pub trait Config{
        type Key;type Value;type EncodedKey:ByteArray;type EncodedValue:ByteArray;type H:HashFn;
        fn encode_key(k:&Self::Key)->Self::EncodedKey;fn encode_value(v:&Self::Value)->Self::EncodedValue;
        fn decode_key(k:&Self::EncodedKey)->Self::Key;fn decode_value(v:&Self::EncodedValue)->Self::Value;
      }
      pub struct HashTable<C:Config,D:Borrow<[u8]>>{}
      impl<C:Config,D:Borrow<[u8]>> HashTable<C,D>{
        pub fn from_raw_bytes(data:D)->Result<HashTable<C,D>,Box<dyn std::error::Error>>{}
        pub fn get(&self,key:&C::Key)->Option<C::Value>{}
      }
      pub struct HashTableOwned<C:Config>{}
      impl<C:Config> HashTableOwned<C>{
        pub unsafe fn from_raw_bytes_unchecked(data:&[u8])->HashTableOwned<C>{}
        pub fn raw_bytes(&self)->&[u8]{}
        pub fn get(&self,key:&C::Key)->Option<C::Value>{}
        pub fn insert(&mut self,key:&C::Key,value:&C::Value)->Option<C::Value>{}
      }
    `);
    const hash=(n:number)=>Bun.write(join(dep,"src/unhash.rs"),`
      pub struct UnHashFn;
      impl HashFn for UnHashFn{#[inline] fn hash(bytes:&[u8])->u32{
        let len=bytes.len();u32::from_le_bytes(bytes[len-${n}..].try_into().unwrap())
      }}`);
    await hash(4);
    return {dep,hash};
}

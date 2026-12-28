import {LLVMRustStringWriteImpl as write, RustString, initialize_available_targets} from "../output/rustc_llvm/src/lib";
import {Blame,build_string} from "../output/rustc_sanitizers/src/ignorelist/ffi";

function stream(text:Uint8Array){
  return build_string(buf=>{
    for(let i=0;i<text.length;i++)write(buf,Uint8Array.prototype.subarray.call(text,i),1);
  });
}

export function exercise(){
  initialize_available_targets();
  const raw=RustString.build_byte_buffer(buf=>{
    const bytes=new Uint8Array([0,13,0xff,1]);
    write(buf,bytes,3);
    Uint8Array.prototype.fill.call(bytes,7);
    write(buf,bytes,1);
  });
  const unicode=stream(TextEncoder.prototype.encode.call(new TextEncoder(),"\uFEFF中文🦀\u0000"));
  const bad=stream(new Uint8Array([0xf0,0x9f]));
  if(!unicode.ok||bad.ok)throw Error("UTF-8 decoder");
  if(raw.length!==4||bad.error.into_bytes().length!==2)throw Error("byte lengths");
  const first=Blame.NONE;
  first.line_no=3;
  if(!Blame.is_none(Blame.NONE)||!Blame.is_some(first))throw Error("copied sentinel");
  return raw.join(",")+"|"+unicode.value+"|"+bad.error.into_bytes().join(",");
}
if(import.meta.main)console.log(exercise());

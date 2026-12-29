// A private, whole-file mapping of a regular file. mmap rejects a zero
// length. Accept only that platform error, never a failure opening a path.
export function mappedFile(path:string){
  if(path.includes("\0"))throw TypeError("path contains a NUL byte");
  try{return Bun.mmap(path,{shared:false});}
  catch(error){
    if(/^Error: EINVAL: [^,]+, mmap$/.test(String(error)))return new Uint8Array();
    throw error;
  }
}

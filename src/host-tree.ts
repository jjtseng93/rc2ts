// A directory entry's metadata, like DirEntry::file_type(), describes the
// entry itself. Never descend into a symlink while clearing a directory.
import {mkdirSync,linkSync,unlinkSync,readdirSync,copyFileSync,rmSync,lstatSync} from "node:fs";

// These private module statics belong to the current Bun isolate. Do not
// expose a worker-shared API until its storage can travel between workers.
export enum Ordering{SeqCst}
export class AtomicBool{
  private readonly slot=new Int32Array(1);
  private constructor(value:boolean){this.slot[0]=Number(value);}
  static new(value:boolean){return new AtomicBool(value);}
  swap(value:boolean,_ordering:Ordering){return !!Atomics.exchange(this.slot,0,Number(value));}
  store(value:boolean,_ordering:Ordering){Atomics.store(this.slot,0,Number(value));}
}

async function mode(path:string){
  const st=await Promise.try(lstatSync,path);
  if(!st)throw Error("missing file metadata");
  return Number(Reflect.get(st,"mode"))&0o170000;
}
// lstat("link/") follows the link. Inspect the original path first for
// ENOENT and ENOTDIR, then classify the final entry without its slashes.
// A final '.' or '..' can let rm remove children before reporting failure.
export function removalEntry(path:string){
  let n=path.length;
  while(n&&path[n-1]==="/")n--;
  const target=path.slice(0,n),last=target.slice(target.lastIndexOf("/")+1);
  return !last||last==="."||last===".."?null:target;
}

// Keep a sync operation's failure in its own Result boundary. Await each
// step before any later command or dependent filesystem operation.
export const TreeFs={
  async create_dir_all(path:string){
    if(path)await Promise.try(mkdirSync,path,{recursive:true});
  },
  async create_dir(path:string){await Promise.try(mkdirSync,path);},
  async copy(src:string,dst:string){await Promise.try(copyFileSync,src,dst);},
  async hard_link(src:string,dst:string){await Promise.try(linkSync,src,dst);},
  async read_dir(path:string){
    // Do not replace malformed names with U+FFFD and later unlink the
    // wrong file. Decode the entire listing before the caller can edit it.
    const readNames:(path:string,encoding:"buffer")=>Uint8Array[]=readdirSync;
    const names=await Promise.try(readNames,path,"buffer");
    const decode=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
    return Array.from(names,b=>TextDecoder.prototype.decode.call(decode,b));
  },
  async remove_dir_all(path:string){
    const original=await mode(path),entry=removalEntry(path);
    if(entry===null)throw Error("directory path must name a specific entry");
    const kind=entry===path?original:await mode(entry);
    if(kind===0o120000){
      if(entry!==path)throw Error("refusing a trailing slash on a symlink");
      await Promise.try(unlinkSync,entry);
      return;
    }
    if(kind!==0o040000)throw Error("not a directory");
    await Promise.try(rmSync,entry,{recursive:true});
  },
  async is_dir(path:string){return await mode(path)===0o040000;},
  async remove_file(path:string){await Promise.try(unlinkSync,path);},
};
export function not_found(error:unknown){
  return error instanceof Error&&Reflect.get(error,"code")==="ENOENT";
}

export function join_path(path:string,name:string){
  if(!path||name.startsWith("/"))return name;
  return path+(path.endsWith("/")?"":"/")+name;
}

class Metadata {
  constructor(private readonly path:string){}
  is_dir(){return TreeFs.is_dir(this.path);}
}
export class DirEntry{
  constructor(private readonly parent:string,private readonly name:string){}
  path(){return join_path(this.parent,this.name);}
  file_name(){return this.name;}
  file_type(){return new Metadata(this.path());}
  metadata(){return new Metadata(this.path());}
}

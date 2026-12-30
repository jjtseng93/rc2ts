import {realpathSync as $realPath, statSync as $statPath} from "node:fs";
import {$message,$resultType,$pathCall} from "./std-file";

const $Canonical=$resultType(),$Stat=$resultType();
// The filename survives a module boundary as UTF-8 text. No PathBuf
// instance has to cross between independent copies of the native library.
export type PathBuf=string;
export const $PathBuf={
    from(path:string){return path;},
    is_relative(path:string){return !path.startsWith("/");},
    canonicalize(path:string){
        try{
            if(path.includes("\0"))return new $Canonical<string,string>(undefined,"file name contained an unexpected NUL byte");
            if(!path)return new $Canonical<string,string>(undefined,"No such file or directory (os error 2)");
            const result=String($pathCall(path,$realPath as (s:string)=>string));
            return new $Canonical<string,string>(result,null);
        }catch(error){return new $Canonical<string,string>(undefined,$message(error));}
    }
};

// A Metadata value records the file kind at the time of the stat call.
// A later Path query must follow symlinks and observe filesystem changes.
// Readonly structural fields allow a Path or Metadata to cross module
// boundaries even when each module has its own copy of this library.
export class $Metadata {
    constructor(readonly kind:number){}
    is_file(){return this.kind===0o100000;}
    is_dir(){return this.kind===0o040000;}
}
export function $metadata(path:string){
    try{
        if(path.includes("\0"))return new $Stat<$Metadata,string>(undefined,"file name contained an unexpected NUL byte");
        if(!path)return new $Stat<$Metadata,string>(undefined,"No such file or directory (os error 2)");
        const info=$pathCall(path,$statPath as (s:string)=>ReturnType<typeof $statPath>);
        const kind=Number(Reflect.get(info!,"mode"))&0o170000;
        return new $Stat<$Metadata,string>(new $Metadata(kind),null);
    }catch(error){return new $Stat<$Metadata,string>(undefined,$message(error));}
}
export class $Path {
    constructor(readonly path:string){}
    static new(path:string){return new $Path(path);}
    display(){return this.path;}
    is_relative(){return $PathBuf.is_relative(this.path);}
    canonicalize(){return $PathBuf.canonicalize(this.path);}
    metadata(){return $metadata(this.path);}
    exists(){return this.metadata().is_ok();}
    is_file(){return this.metadata().value?.is_file()??false;}
    is_dir(){return this.metadata().value?.is_dir()??false;}
}
export const $path={Path:$Path,PathBuf:$PathBuf};
export const $std={path:$path,fs:{metadata:$metadata}};

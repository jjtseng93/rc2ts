import {realpathSync as $realPath, statSync as $statPath} from "node:fs";
import {$message,$resultType,$pathCall} from "./std-file";

const $Canonical=$resultType();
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
    },
    is_file(path:string){
        try{
            const info=$pathCall(path,$statPath as (s:string)=>ReturnType<typeof $statPath>);
            return (Number(Reflect.get(info!,"mode"))&0o170000)===0o100000;
        }catch{return false;}
    }
};
class $Path {
    constructor(private readonly path:string){}
    is_relative(){return $PathBuf.is_relative(this.path);}
    canonicalize(){return $PathBuf.canonicalize(this.path);}
    is_file(){return $PathBuf.is_file(this.path);}
}
export function Path(path:PathBuf){return new $Path(path);}

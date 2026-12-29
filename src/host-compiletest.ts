export {Err,Ok,type Result} from "./host-toolchain";
export {quoted} from "./host-numbers";

// Owned by the external compiletest_rs provider. The provider supplies
// defaults, platform values, dependency cleanup and the actual test runner.
export interface SuiteConfig<M>{
    mode:M;
    src_base:PathBuf;
    llvm_filecheck:PathBuf|null;
    filters:string[];
    strict_headers:boolean;
    build_base:PathBuf;
    target_rustcflags:string|null;
    link_deps():void;
    clean_rmeta():void;
}
export interface Compiletest<M>{
    Config:{default():SuiteConfig<M>};
    common:{Mode:{readonly Assembly:M}};
    run_tests(config:SuiteConfig<M>):void;
}
class Args{
    private readonly words:string[]=[];
    constructor(){for(const s of Array.from(Bun.argv,String))this.words.push(s);}
    private cursor=1;
    skip(count:number){this.cursor+=count;return this;}
    next(){
        if(this.cursor>=this.words.length)return undefined;
        return this.words[this.cursor++];
    }
    extend(target:string[]){
        for(let s=this.next();s!==undefined;s=this.next())target.push(s);
    }
}
export const std={env:{args(){return new Args();}},process:{exit(status:number):never{return process.exit(status);}}};
export class PathBuf{
    private constructor(readonly text:string){}
    static from(s:string){if(!s.isWellFormed())throw Error("invalid path");return new PathBuf(s);}
}

import {BytePath} from "../src/host-tool";
import {PathKindImpl,PathKind,SearchPath} from "../output/rustc_session/src/search_paths";
class Target {tuple(){return "🍏";}}
class Dcx {early_fatal(msg:string):never{throw Error(msg);}}
const root=BytePath.from("/🌍/..");
const triple=new Target(),dcx=new Dcx();
const arg=await SearchPath.from_cli_opt(root,triple,dcx,"dependency=@RUSTC_BUILTIN目錄",true);
if(!(arg instanceof SearchPath))throw Error();
console.log(PathKindImpl.matches(arg.kind,PathKind.All));
console.log(Buffer.prototype.toString.call(Buffer.from(arg.dir.raw()),"utf8"));
const local=await SearchPath.from_sysroot_and_triple(root,triple.tuple());
if(!(local instanceof SearchPath))throw Error();
console.log(Buffer.prototype.toString.call(Buffer.from(local.dir.raw()),"utf8"));

import {Session,NativeLib,CanonicalizedPath,extra_compiler_flags,was_invoked_from_cargo} from "../output/rustc_session/src/utils";
import {NativeLibKind as Kind,NativeLibKindValue} from "../output/rustc_structures/src/native_lib_kind";

class Guard {
  active=true;
  [Symbol.dispose](){this.active=false;}
  run<R>(f:()=>R){
    try{return f();}finally{this[Symbol.dispose]();}
  }
}
class Profiler {
  label="";
  verbose_generic_activity(what:string){this.label=what;return new Guard();}
}
const prof=new Profiler();
const session=new Session(prof);
const guard=session.timer("編譯");
guard[Symbol.dispose]();
if(prof.label!=="編譯"||session.time("編譯",()=>4)!==4)throw Error("time");
const library=NativeLib("📚",null,new NativeLibKindValue({tag:Kind.Static,bundle:null,whole_archive:null,export_symbols:null}),null);
if(library.has_modifiers())throw Error("unspecified");
library.kind=new NativeLibKindValue({tag:Kind.Dylib,as_needed:false});
if(!library.has_modifiers())throw Error("explicit");
library.kind=new NativeLibKindValue({tag:Kind.Unspecified});
library.verbatim=false;
if(!library.has_modifiers())throw Error("verbatim");
const path=CanonicalizedPath.new("空/../🌸");
if(path.original()!=="空/../🌸"||!String(await path.canonicalized()).endsWith("/空/../🌸"))throw Error("absolute");
const empty=CanonicalizedPath.new("");
if(await empty.canonicalized()!==empty.original())throw Error("empty");
console.log(was_invoked_from_cargo(),JSON.stringify(extra_compiler_flags()));

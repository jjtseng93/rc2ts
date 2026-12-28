import {
  CrateType,CrateType_default,TryFromSymbolForCrateType,DisplayForCrateType,
  IntoDiagArgForCrateType,impl,all,all_stable,has_metadata
} from "../output/rustc_structures/src/crate_type";
import {IntoDiagArgForCow,IntoDiagArgForString,IntoDiagArgForStr} from "../output/rustc_error_messages/src/diagnostic_impls.String";
import {Cow,Ok,Err} from "../src/compat";
class Recorder{
  text="";
  readonly failure=Err(Error("fmt"));
  pad(s:string){this.text+=String(s);return s!=="bin"?Ok(undefined):this.failure;}
}

export function verify(){
  const cmp=new impl<number>().stable_cmp_with_context(7),parse=new TryFromSymbolForCrateType();
  const diag=new IntoDiagArgForCrateType(),out=new Recorder();
  const entries=all(),stable=all_stable();
  if(entries.length!==8||stable.length!==7||CrateType_default()!==CrateType.Rlib)throw Error("size/default");
  let count=0,index=0;
  for(const [name,type] of entries){
    const parsed=parse.try_from(name);
    if(!parsed.ok||parsed.value!==type)throw Error("wrong symbol");
    if(index<stable.length&&(stable[index][0]!==name||stable[index][1]!==type))throw Error("stable");
    if(cmp(type,type)!==0||cmp(type,CrateType.Sdylib)>0||cmp(CrateType.Rlib,CrateType.Dylib)!==1)throw Error("order");
    if(has_metadata(type))count++;
    const written=DisplayForCrateType.fmt(type,out);
    if(written.ok!==(type!==CrateType.Executable)||!written.ok&&written!==out.failure)throw Error("writer result");
    const arg=diag.full_string(type);
    if(arg.tag!=="Str"||arg.data!==(name==="lib"?"rlib":name))throw Error("argument");
    index++;
  }
  if(count!==4||out.text!=="rlibrlibdylibcdylibstaticlibproc-macrobinsdylib")throw Error(out.text);
  for(const text of ["__proto__","toString","🙂🦀","😀\x00測試",""]){
    if(parse.try_from(text).ok)throw Error("unknown");
    const borrowed=IntoDiagArgForStr.full_string(text),owned=IntoDiagArgForString.full_string(text);
    const cow=IntoDiagArgForCow.full_string(Cow.Borrowed(text));
    if(borrowed.tag!=="Str"||owned.tag!==borrowed.tag||cow.tag!==owned.tag||
      borrowed.data!==text||owned.data!==text||cow.data!==text)throw Error("string storage");
  }
}
if(import.meta.main)verify();

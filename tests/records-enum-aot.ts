import {NativeLibKind as Kind,NativeLibKindValue} from "../output/rustc_structures/src/native_lib_kind";
import {None,Some,type Option,type bool} from "../src/compat";

function inspect(lib:NativeLibKindValue){
  console.log(lib.value.tag,lib.has_modifiers(),lib.is_statically_included(),lib.is_dllimport());
}
const options:Option<bool>[]=[None,Some(false),Some(true)];
for(const bundle of options)for(const whole_archive of options)for(const export_symbols of options){
  inspect(new NativeLibKindValue({tag:Kind.Static,bundle,whole_archive,export_symbols}));
}
for(const as_needed of options){
  inspect(new NativeLibKindValue({tag:Kind.Dylib,as_needed}));
  inspect(new NativeLibKindValue({tag:Kind.Framework,as_needed}));
  inspect(new NativeLibKindValue({tag:Kind.RawDylib,as_needed}));
}
inspect(new NativeLibKindValue({tag:Kind.LinkArg}));
inspect(new NativeLibKindValue({tag:Kind.WasmImportModule}));
inspect(new NativeLibKindValue({tag:Kind.Unspecified}));

import {split_extern_opt} from "../output/rustc_session/src/config/externs";
import {EarlyDiagCtxt,UnstableOptions} from "../src/host-api";
for (const name of ["bar","foo:bar","foo::bar","foo::bar::baz","foo-disable","foo=path","bar=🙂"]){
 const r=split_extern_opt(new EarlyDiagCtxt(),new UnstableOptions(true),name);
 if(r.ok)console.log(JSON.stringify(r.value));
 else {console.log(r.error.message);r.error.cancel();}
}

import {RustcVersion as V} from "../output/rustc_ast/src/attr/version";

const first=V.current_overridable();
console.log(first.major,first.minor,first.patch);
first.patch=65535;
Reflect.set(Bun.env,"RUSTC_OVERRIDE_VERSION_STRING","71.4.5");
console.log(V.current_overridable().patch);
for(const text of ["1.2.3","+1.2.3","65535.2.3","1.2.3.4","1.2","2.3.4-rc","1.2.🐉"]){
  const value=V.parse_str_strict(text);
  if(value){
    let s="";
    const r=value.fmt({write_str(v:string){s+=v;return {ok:true,value:undefined};}});
    console.log(s,r.ok);
  }else console.log("none");
}

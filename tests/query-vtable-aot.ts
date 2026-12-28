import {QueryMode,QueryVTable} from "../output/rustc_middle/src/query/system";
import type {QueryCache,QueryKey} from "../output/rustc_middle/src/query/system.imports";
import {Err,Ok,Option,type fmt} from "../src/compat";

class Key implements QueryKey {
  calls=0;
  constructor(readonly local:number|null){}
  as_local_key(){this.calls++;return Option(this.local);}
}
interface Cache extends QueryCache {Key:Key;Value:number}
class Out implements fmt.Write {
  text="";
  constructor(readonly error:Error|null){}
  write_str(s:string){
    this.text+=s;
    if(this.error)return Err(this.error);
    return Ok(undefined);
  }
}
const v=new QueryVTable<void,Cache>();
v.name="查詢🧩";
v.format_value=(value:number)=>value.toString();
if(v.format_value(QueryMode.Get)!=="0"||v.format_value(QueryMode.EnsureOk)!=="1")throw Error("callback");
for(const enabled of [false,true]){
  v.cache_on_disk_local=enabled;
  for(const separate of [false,true]){
    v.separate_provide_extern=separate;
    for(const n of [null,0,42]){
      const k=new Key(n);
      if(v.will_cache_on_disk_for_key(k)!==(enabled&&(!separate||n!==null)))throw Error("cache predicate");
      if(k.calls!==(enabled&&separate?1:0))throw Error("short-circuit");
    }
  }
}
const success=new Out(null),error=Error("write"),failed=new Out(error);
if(!v.fmt(success).ok||success.text!==v.name)throw Error("format");
const result=v.fmt(failed);
if(result.ok||result.error!==error||failed.text!==v.name)throw Error("write failure");
console.log(success.text);

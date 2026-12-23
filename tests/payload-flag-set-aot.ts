import {SanitizerSet} from "../output/rustc_structures/src/sanitizer_set";
import {
  test_combine_with_defaults_no_conflict,
  test_combine_with_defaults_safestack_address_conflict,
  test_combine_with_defaults_empty_explicit,
  test_combine_with_defaults_safestack_cfi,
} from "../output/rustc_structures/src/tests";
import {SanitizerSet as Flags} from "../output/rustc_target/src/spec/index";
import {target as asan} from "../output/rustc_target/src/spec/targets/x86_64_unknown_linux_gnuasan";
import {target as gnu} from "../output/rustc_target/src/spec/targets/x86_64_unknown_linux_gnu";
import {Err,Ok,serde,type fmt,type schemars} from "../src/compat";

class Writer {
  text="";
  calls=0;
  constructor(private fail=0){}
  write_str(text:string):fmt.Result{
    if(++this.calls===this.fail)return Err(Error("write "+this.calls));
    this.text+=text;
    return Ok(undefined);
  }
}
class Reader implements serde.Deserializer<"input"> {
  declare Error:string;
  constructor(private data:Uint8Array){}
  deserialize_string(visitor:serde.StringVisitor<string>){return visitor.visit_bytes(this.data);}
  custom(s:string){return "custom: "+s;}
  invalid_value(bytes:Uint8Array,expected:string){return "invalid "+bytes.length+" bytes, expected "+expected;}
}
const encoder=new TextEncoder();
function parse(data:Uint8Array){
  const result=SanitizerSet.deserialize(new Reader(data));
  if(result.ok){
    if(!(result.value instanceof SanitizerSet))throw Error("unexpected flag type");
    console.log(result.value.bits());
  }else console.log(result.error);
}

if(Flags!==SanitizerSet||asan().options.default_sanitizers!==SanitizerSet.ADDRESS)
  throw Error("incorrect flag reexport");
console.log(gnu().options.supported_sanitizers.bits());
test_combine_with_defaults_no_conflict();
test_combine_with_defaults_safestack_address_conflict();
test_combine_with_defaults_empty_explicit();
test_combine_with_defaults_safestack_cfi();
const all=SanitizerSet.all(),out=new Writer();
if(!all.fmt(out).ok)throw Error("format failed");
console.log(out.text);
console.log(all.debug());
console.log(SanitizerSet.schema_name(),SanitizerSet.empty().bits(),SanitizerSet.default().bits(),all.bits());
const schema=SanitizerSet.json_schema({} as schemars.SchemaGenerator);
console.log(schema.type,schema.enum.join(","));
for(const flag of all.iter()){
  const name=flag.as_str();
  if(name===null)throw Error("missing label");
  parse(TextEncoder.prototype.encode.call(encoder,name));
}
parse(TextEncoder.prototype.encode.call(encoder,"名稱🦀"));
parse(new Uint8Array([0xF0,0x9F]));
for(let fail=1;fail<=3;fail++){
  const writer=new Writer(fail),result=all.fmt(writer);
  if(result.ok)throw Error("missing write error");
  console.log(writer.calls,writer.text);
}
const unknown=new SanitizerSet(0xc001);
console.log(unknown.debug());
for(const part of unknown.iter())console.log(part.mask);
function exercise(bits:number){
  const value=new SanitizerSet(bits),defaults=new SanitizerSet(((bits*31)^0x5a5a)&0xffff);
  const pair=value.mutually_exclusive(),combined=value.combine_with_defaults(defaults);
  console.log(bits,pair?.[0].mask??0,pair?.[1].mask??0,combined.bits(),defaults.bits());
}
for(let bits=0;bits<=all.bits();bits++)exercise(bits);

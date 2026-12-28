import {ProcMacroParser as Plain, ProcMacroAttributeParser as Attr,
  ProcMacroDeriveParser as Derive, RustcBuiltinMacroParser as Builtin} from "../output/rustc_attr_parsing/src/attributes/proc_macro_attrs";
import {SliceIter, AMBIGUOUS_DERIVE_HELPERS as warning,
  type AcceptContext, type ArgParser, type Span} from "../output/rustc_attr_parsing/src/attributes/proc_macro_attrs.imports";
import {Symbol as Name} from "../output/rustc_span/src/symbol.partial";
import {Ok,Err} from "../src/compat";

class Args {
  constructor(readonly elements:Item[]|null=null,readonly span=11,readonly malformed=false){}
  as_list(){return this.elements===null?null:this;}
  as_no_args(){return !this.elements&&!this.malformed?Ok(undefined):Err(this.span);}
  mixed(){return new SliceIter(this.elements!);}
}
class Item {
  readonly name:Name;
  constructor(text:string,readonly nested=new Args(),readonly at=23){this.name=new Name(text);}
  meta_item(){
    if(this.name.text==="panic")throw Error("read past first error");
    return this.name.text==="literal"?null:this;
  }
  span(){return this.at;}
  args(){return this.nested;}
  path(){return this;}
  word(){return this.name.text==="a::b"?null:{name:this.name,span:this.at};}
  word_is(value:string){return this.name.text===value;}
}
class Context {
  readonly attr_span=47;
  trace="";
  adcx(){return this;}
  expect_no_args(args:Args){
    if(!args.as_no_args().ok){this.trace+="args";return null;}
    return undefined;
  }
  expect_list(args:Args,span:number){
    if(!args.as_list())this.expected_list(span);
    return args.as_list();
  }
  expected_list(at:number){this.trace+="list"+at;}
  expected_identifier(at:number){this.trace+="ident"+at;}
  expected_not_literal(at:number){this.trace+="literal"+at;}
  expected_no_args(at:number){this.trace+="extra"+at;}
  expected_at_least_one_argument(at:number){this.trace+="empty"+at;}
  expected_specific_argument(at:number,names:readonly string[]){this.trace+=names.join("/")+at;}
  emit_lint(id:typeof warning,message:string,span:number){
    if(id!==warning||message!=="there exists a built-in attribute with the same name")throw Error("wrong lint");
    this.trace+="warning"+span;
  }
}
function run(trace:string,input:Args,optional=false,result=""){
  const state=new Context(),cx=state as unknown as AcceptContext,args=input as unknown as ArgParser;
  const out=optional?Builtin.convert(cx,args):Derive.convert(cx,args);
  if(state.trace!==trace)throw Error(state.trace+" != "+trace);
  if(out===null){if(result)throw Error("lost payload");return;}
  if(typeof out==="number"||out.tag!==(optional?102:85))throw Error("tag");
  const data=out.v0;
  const key="trait_name" in data?data.trait_name:data.builtin_name;
  if(String(key)+"/"+data.helper_attrs.as_slice().join(",")!==result)throw Error("payload");
}
const span=15 as unknown as Span;
if(Plain.CREATE(span)!==83||Attr.CREATE(span)!==84||Plain.ALLOWED_TARGETS!==Attr.ALLOWED_TARGETS)throw Error("shared constants");
const name=new Item("推導"),panic=new Item("panic"),lit=new Item("literal");
function nested(items:Item[]){return new Args([name,new Item("attributes",new Args(items))]);}
run("list47",new Args());
run("",new Args(),true,"null/");
run("list47",new Args(null,42,true),true);
run("empty11",new Args([]));
run("literal23",new Args([lit,panic]));
run("ident23",new Args([new Item("a::b"),panic]));
run("ident23",new Args([new Item("self"),panic]));
run("args",new Args([new Item("name",new Args([])),panic]));
run("literal23",new Args([name,lit]));
run("attributes23",new Args([name,new Item("other")]));
run("list23",new Args([name,new Item("attributes")]));
run("ident23",nested([lit,panic]));
run("args",nested([new Item("x",new Args([])),panic]));
run("ident23",nested([new Item("_"),panic]));
run("ident23",nested([new Item("a::b"),panic]));
run("",new Args([name]),true,"推導/");
run("warning99",nested([new Item("inline",new Args(),99),new Item("🦀")]),false,"推導/inline,🦀");
run("extra23",new Args([name,new Item("attributes",new Args([])),name,panic]),false,"推導/");
console.log("proc_macro derive 推導/inline,🦀");

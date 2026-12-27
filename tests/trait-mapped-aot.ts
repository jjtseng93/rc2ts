import {RustcMacroTransparencyParser as parser} from "../output/rustc_attr_parsing/src/attributes/transparency";
import type {AcceptContext,ArgParser} from "../output/rustc_attr_parsing/src/attributes/@transparency";

class Context{
  readonly attr_span={id:1};
  readonly value_span={id:2};
  trace="";
  constructor(readonly name:string|null){}
  expect_name_value(args:unknown,span:unknown,key:unknown){
    if(args!==this||span!==this.attr_span||key!==null)throw Error("input");
    this.trace+="n";return this.name==="missing"?null:this;
  }
  value_as_str(){this.trace+="s";return this.name;}
  adcx(){return this;}
  expected_specific_argument_strings(span:unknown,values:readonly string[]){
    if(span!==this.value_span)throw Error("diagnostic span");
    this.trace+="!"+values.join("/");
  }
}
for(const name of ["missing",null,"transparent","semiopaque","opaque","", "🦀"]){
  const cx=new Context(name);
  const result=parser.convert(cx as unknown as AcceptContext,cx as unknown as ArgParser);
  console.log(cx.trace,JSON.stringify(result));
}

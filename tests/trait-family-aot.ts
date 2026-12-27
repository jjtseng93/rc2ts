import {DebuggerVisualizerParser as Parser} from "../output/rustc_attr_parsing/src/attributes/debugger";
import type {AcceptContext,ArgParser} from "../output/rustc_attr_parsing/src/attributes/@debugger";
import type {DebugVisualizer} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import {ThinVec} from "../src/collections";
class Pos{
  constructor(readonly at:number){}
  to(other:Pos){return this.at+".."+other.at;}
}
class Context{
  trace="";
  attr_span=new Pos(1);
  value_span=new Pos(8);
  constructor(readonly name:string,readonly valid=true){}
  expect_single_element_list(arg:unknown,span:unknown){
    if(arg!==this||span!==this.attr_span)throw Error("invalid source");
    this.trace+="l";return this.name==="empty"?null:this;
  }
  span(){return this.attr_span;}
  expect_name_value(item:unknown,span:unknown,key:unknown){
    if(item!==this||span!==this.attr_span||key!==null)throw Error("invalid pair");
    this.trace+="n";
    return this.name==="missing"?null:{_0:{name:this.name,span:new Pos(3)},_1:this};
  }
  adcx(){return this;}
  expected_specific_argument(pos:Pos,options:readonly string[]){this.trace+="?"+pos.at+options.join(",");}
  expect_string_literal(value:unknown){
    if(value!==this)throw Error("expected pair");
    this.trace+="s";return !this.valid?null:this.name==="natvis_file"?"測試🦀":"";
  }
}
for(const ctx of [new Context("empty"),new Context("missing"),new Context("🦀"),new Context("natvis_file",false),
    new Context("gdb_script_file"),new Context("natvis_file")]){
  const items=Parser.extend(ctx as unknown as AcceptContext,ctx as unknown as ArgParser);
  const vec=ThinVec.new<DebugVisualizer>();
  for(const item of items)vec.push(item);
  const result=Parser.CONVERT(vec,ctx.attr_span as unknown as DebugVisualizer["span"]);
  if(typeof result==="number"||result.tag!==16||result.v0!==vec)throw Error("invalid conversion");
  console.log(ctx.trace,JSON.stringify(items));
}

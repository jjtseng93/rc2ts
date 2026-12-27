import {NonExhaustiveParser} from "../output/rustc_attr_parsing/src/attributes/non_exhaustive";
import type {FinalizeCheckContext as Context,Span} from "../output/rustc_attr_parsing/src/attributes/@non_exhaustive";
import {ThinVec} from "../src/collections";
let calls=0,errors=0;
class Field{
  constructor(readonly present:boolean){}
  default_value(){calls++;return this.present?this:null;}
}
const fields=ThinVec.new<Field>(),data={tag:"Struct",fields} as const;
const attr="🦀" as unknown as Span,target="測試" as unknown as Span;
class Inputs{
  target_span=target;
  constructor(readonly ast_target:Context["ast_target"]){}
  emit_err(error:Parameters<Context["emit_err"]>[0]){
    if(error.fields.attr_span!==attr||error.fields.defn_span!==target||error.primary!=="attr_span"||
      !error.labels.defn_span.includes("default field")||!error.message.includes("#[non_exhaustive]"))throw Error("invalid diagnostic");
    errors++;
  }
}
function run(input:Context["ast_target"]){
  NonExhaustiveParser.finalize_check(new Inputs(input) as unknown as Context,attr);
  console.log(calls,errors);
}
run({tag:"Struct",v2:data});
fields.push(new Field(false));
run({tag:"Variant",v0:{data}});
fields.push(new Field(true));
fields.push(new Field(true));
run({tag:"Struct",v2:data});
run({tag:"Variant",v0:{data}});
run({tag:"Delegation"});
run({tag:"Variant",v0:{data:{tag:"Unit"}}});
